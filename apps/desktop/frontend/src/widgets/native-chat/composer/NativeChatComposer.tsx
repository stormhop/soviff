import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUp,
  CornerDownRight,
  File,
  FileImage,
  FileVideo,
  ListEnd,
  Loader2,
  LockKeyhole,
  PencilRuler,
  Plus,
  Reply,
  Settings,
  Square,
  X,
  ArrowUpRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/Hint";
import { ChatImageViewer } from "../images/ChatImageViewer";
import { QueuedMessages } from "./QueuedMessages";
import { chatCommands, goalCommand, viewCommand } from "./model/slash-commands";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { MessagePayload } from "../../../entities/session/model/types";
import { availableModes, normalizeMode } from "../../../entities/harness/model/types";
import { api } from "../../../shared/api/client";
import { focusedByPointer } from "../../../shared/lib/last-input";
import { isStoredFileAttachment } from "./model/attachments";
import {
  formatNativeChatFileReference,
  formatNativeChatImageReference,
} from "./model/file-references";
import { NativeChatComposerToolbar, type NativeChatComposerControl } from "./NativeChatComposerToolbar";
import { NativeChatComposerPrimaryButton } from "./NativeChatComposerPrimaryButton";
import { NativeChatComposerModeChip } from "./NativeChatComposerModeChip";
import { NativeChatContextUsageRing } from "./NativeChatContextUsageRing";
import { ComposerSuggestions } from "./ComposerSuggestions";
import { NativeChatPromptEditor, type StartLiveText } from "./NativeChatPromptEditor";
import { NativeChatPromptPill } from "./NativeChatPromptPill";
import { ChatSignIn } from "./ChatSignIn";
import { SessionOptions } from "./SessionOptions";
import { TeamsPicker } from "./TeamsPicker";
import { NativeChatDictationButton } from "./NativeChatDictationButton";
import { PermissionPicker } from "./PermissionPicker";
import type { NativeChatComposerProps } from "./model/types";
import "./composer.css";
import { useDelayed } from "../../../shared/lib/use-delayed";

export function NativeChatComposer(props: NativeChatComposerProps) {
  const language = useLanguage();
  const {
    threadId,
    repo,
    workspaceId,
    value,
    onChange,
    promptSuggestion = "",
    active,
    attaching,
    missingAttachment,
    onAttachFile,
    onAttachProjectPath,
    onAttachmentError,
    onSend,
    reply,
    onCancelReply,
    onRevealReply,
    onStop,
    running,
    stopping = false,
    disabled = false,
    hasMessages = false,
    hasHandoffTarget,
    provider: currentProvider,
    modelCatalog,
    usage,
    mode,
    planMode = false,
    onTogglePlanMode,
    onCompact,
    onConversationCommand,
    attachments,
    queued,
    queuePaused = false,
    queuePauseReason,
    onQueue,
    onRemoveQueued,
    onResumeQueue,
    onClearQueue,
    onSendAllQueued,
    onRetryQueued,
    onRemoveAttachment,
    joinedTop = false,
    glowing = false,
  } = props;

  const orchestrationEnabled = useSettingsStore((s) => s.settings.orchestrationEnabled);
  const defaultTeamId = useSettingsStore((s) => s.settings.defaultTeamId);
  const sendWithModifier = useSettingsStore((s) => s.settings.chatSendWithModifier);
  const queueFollowups = useSettingsStore((s) => s.settings.chatQueueFollowups);
  const servers = useSettingsStore((s) => s.settings.mcpServers);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const historyIndex = useRef(-1);

  async function updateQueue(
    data: { prompt?: string; ids?: string[]; id?: string },
    route = "queue/update",
  ) {
    try {
      await api(route, { threadId, ...data });
      return true;
    } catch (error) {
      onAttachmentError(String(error));
      return false;
    }
  }

  function steerQueued(id: string) {
    void updateQueue({ id }, "queue/steer");
  }

  const [mcpOpen, setMcpOpen] = useState(false);
  const [picker, setPicker] = useState<"model" | "teams" | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);
  const [previewId, setPreviewId] = useState<string>();
  const localInputRef = useRef<HTMLElement>(null);
  const taRef = props.inputRef ?? localInputRef;
  const liveText = useRef<StartLiveText | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mcpRef = useRef<HTMLDivElement>(null);
  const focusComposer = () => taRef.current?.focus();

  useEffect(() => {
    if (!mcpOpen) return;
    const onDown = (e: MouseEvent) => {
      if (mcpRef.current && !mcpRef.current.contains(e.target as Node)) {
        setMcpOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMcpOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [mcpOpen]);

  const mention = value.match(/(?:^|\s)@([^\s@]*)$/);
  const prefix = mention?.[1] || "";
  const mentionQuery = useQuery({
    queryKey: ["project-files", workspaceId, repo, prefix],
    enabled: Boolean(repo && mention && !props.createLabel),
    queryFn: ({ signal }) =>
      api<string[]>("project/files", { repo, workspaceId, path: prefix }, signal),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === workspaceId && previousQuery?.queryKey[2] === repo
        ? previous?.filter((path) => path.toLowerCase().includes(prefix.toLowerCase()))
        : undefined,
  });
  const mentions = mention && dismissed !== value ? mentionQuery.data || [] : [];
  const files = new Map(
    attachments
      .filter((a) => a.kind === "file" || a.kind === "folder")
      .map((a) => {
        const ref = a.path || a.label;
        return [formatNativeChatFileReference(ref), ref] as const;
      }),
  );
  const attachingSlowly = useDelayed(!!attaching);
  const imageAttachments = attachments.filter((a) => a.kind === "image");
  const previews = imageAttachments.flatMap((image, index) =>
    image.previewUrl ? [{ itemId: image.id, index, name: image.label, src: image.previewUrl }] : [],
  );
  const previewIndex = previews.findIndex(image => image.itemId === previewId);
  const images = new Set(
    imageAttachments.map((_, i) => formatNativeChatImageReference(i + 1)),
  );
  const separateAttachments = attachments.filter(
    (a) => a.kind !== "image" && a.kind !== "file" && a.kind !== "folder",
  );

  function attachFile(path: string) {
    onAttachProjectPath(path, value);
    focusComposer();
  }

  const canSteer = ["codex", "claude", "fake"].includes(currentProvider?.kind || "");
  const permissionProvider =
    modelCatalog?.claudeAuto && currentProvider?.capabilities
      ? {
          ...currentProvider,
          capabilities: {
            ...currentProvider.capabilities,
            modes: ["ask", "accept-edits", "auto", "full-access", "own"],
          },
        }
      : currentProvider;
  const modes = availableModes(permissionProvider);
  const effectiveMode = normalizeMode(mode, permissionProvider);
  const ctxWindow = usage?.contextWindow || 0;
  const canCompact = Boolean(currentProvider?.capabilities?.compact && onCompact && hasMessages);
  const hasContent = Boolean(
    value.trim() || imageAttachments.length > 0 || attachments.some(isStoredFileAttachment),
  );
  const busy = running;
  const showPrimaryStop = running && !hasContent;
  const teamCoordinator = props.teamRole === "coordinator";
  const researchWorker = props.teamRole === "research" || (props.team?.readOnly && props.teamRole && !teamCoordinator);
  const teamSelected = Boolean(props.team);

  const availableSlashCommands = useMemo(
    () =>
      chatCommands(
        currentProvider?.kind || "",
        !!currentProvider?.capabilities?.plan,
        canCompact,
        hasMessages,
        running,
        hasHandoffTarget,
        teamSelected,
        !!currentProvider?.capabilities?.goal,
      ).filter((command) => repo || command.cmd !== "/diff"),
    [repo, currentProvider, canCompact, hasMessages, running, hasHandoffTarget, teamSelected],
  );

  const skillAgent = currentProvider?.kind;
  const skillQuery = useQuery({
    queryKey: ["composer-skills", repo, workspaceId, skillAgent],
    enabled: Boolean(repo && (skillAgent === "claude" || skillAgent === "codex") && /[$/]/.test(value)),
    queryFn: ({ signal }) =>
      api<string[]>("project/skills", { repo, workspaceId, provider: skillAgent }, signal),
  });
  const skills = useMemo(
    () => (skillQuery.data || []).map((name) => (skillAgent === "codex" ? "$" : "/") + name),
    [skillQuery.data, skillAgent],
  );
  const slashPrefix = value.match(/(?:^|\s)([$/][^\s/]*)$/)?.[1];
  const slashMatches = useMemo(() => {
    if (!slashPrefix || dismissed === value) return [];
    const commands = value === slashPrefix ? availableSlashCommands : [];
    const query = slashPrefix.slice(1).toLowerCase();
    return [
      ...commands.filter((c) => c.cmd.startsWith(slashPrefix.toLowerCase())),
      ...skills
        .filter(
          (token) =>
            token.slice(1).toLowerCase().startsWith(query) &&
            !commands.some((c) => c.cmd === token),
        )
        .map((cmd) => ({ cmd, desc: msg("Workspace skill") })),
    ];
  }, [language, slashPrefix, dismissed, value, availableSlashCommands, skills]);

  function applySlash(cmd: string) {
    if (cmd === "/mcp") {
      onChange("");
      setMcpOpen(true);
      return;
    }
    if (cmd === "/model") {
      onChange("");
      setPicker(teamSelected ? "teams" : "model");
      return;
    }
    if (cmd === "/plan" && currentProvider?.capabilities?.plan && onTogglePlanMode) {
      onChange("");
      onTogglePlanMode(true);
      requestAnimationFrame(() => taRef.current?.focus());
      return;
    }
    if (["/clear", "/fork", "/btw", "/side", "/handoff", "/diff", "/usage", "/copy"].includes(cmd)) {
      onChange("");
      onConversationCommand(cmd);
      return;
    }
    if (cmd === "/compact") {
      onChange("");
      onCompact?.();
      return;
    }
    onChange(value.slice(0, value.length - (slashPrefix?.length || 0)) + cmd + " ");
    requestAnimationFrame(() => taRef.current?.focus());
  }

  function submit(alternate = false) {
    if (attaching || missingAttachment || props.needsSignIn) return;
    const trimmed = value.trim();
    if (!trimmed && imageAttachments.length === 0 && !attachments.some(isStoredFileAttachment)) return;
    const lower = trimmed.toLowerCase();
    if (lower === "/mcp") {
      onChange("");
      setMcpOpen(true);
      return;
    }
    if (lower === "/model") return applySlash(lower);
    if (lower === "/compact" && canCompact) {
      onChange("");
      onCompact?.();
      return;
    }
    if (lower === "/clear" || lower === "/fork" || lower === "/handoff") {
      if (availableSlashCommands.some((c) => c.cmd === lower)) {
        onChange("");
        onConversationCommand(lower);
        return;
      }
    }
    const side = trimmed.match(/^(\/side|\/btw)(?:\s+([\s\S]*))?$/i);
    if (side && availableSlashCommands.some((c) => c.cmd === side[1].toLowerCase())) {
      onChange("");
      onConversationCommand(side[1].toLowerCase(), side[2]);
      return;
    }
    const view = viewCommand(trimmed);
    if (view && availableSlashCommands.some((c) => c.cmd === view.cmd)) {
      if (view.cmd === "/rename" && !view.rest) return;
      onChange("");
      onConversationCommand(view.cmd, view.rest);
      return;
    }
    const goal = availableSlashCommands.some((c) => c.cmd === "/goal") ? goalCommand(trimmed) : null;
    if (goal === "clear" || goal === "pause") {
      onChange("");
      onConversationCommand("/goal", goal);
      return;
    }
    if (props.needsModel) {
      setPicker("model");
      return;
    }
    if (busy && goal) {
      onQueue(trimmed, "queue");
      return;
    }
    if (busy) {
      const wantSteer = alternate ? queueFollowups : !queueFollowups;
      onQueue(trimmed, canSteer && wantSteer ? "steer" : "queue");
      return;
    }
    onSend(trimmed);
  }

  const attach = (
    <Hint label={msg("Attach file")}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={msg("Attach file")}
        disabled={disabled}
        onClick={() => fileInput.current?.click()}
      >
        <Plus className="size-4" />
      </Button>
    </Hint>
  );

  const left: NativeChatComposerControl[] = [
    { id: "attach", priority: 6, content: attach },
    {
      id: "permissions",
      priority: 5,
      content: researchWorker ? (
        <Hint label={msg("Read-only research")}>
          <span role="img" aria-label={msg("Read-only research")} className="inline-flex size-8 items-center justify-center">
            <LockKeyhole className="size-4" aria-hidden />
          </span>
        </Hint>
      ) : (
        <PermissionPicker
          mode={effectiveMode}
          modes={modes}
          provider={currentProvider}
          disabled={disabled}
          onSelect={props.onChangeMode}
          focusComposer={focusComposer}
        />
      ),
    },
  ];

  const legacyPlanPrefix = currentProvider?.capabilities?.plan ? value.match(/^\/plan\s/)?.[0] || "" : "";
  const isPlanActive = Boolean(planMode || legacyPlanPrefix);
  const suggested = !!promptSuggestion && !disabled && !running && value === legacyPlanPrefix;
  const acceptSuggestion = () => {
    if (!suggested) return;
    onChange(legacyPlanPrefix + promptSuggestion);
    focusComposer();
  };
  const acceptFromOutside = useEffectEvent(acceptSuggestion);
  useEffect(() => {
    if (!active || !suggested) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
      const input = taRef.current;
      if (!input?.checkVisibility() || input.closest("[inert]") || document.querySelector("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return;
      const from = document.activeElement;
      if (from && from !== document.body) {
        if (!focusedByPointer() || from.closest("input, textarea, [contenteditable=true]")) return;
        const opener = from.closest(".workspace-tab, [data-sidebar-chat]");
        if (!opener && from.closest("[data-native-chat-root]") !== input.closest("[data-native-chat-root]")) return;
      }
      event.preventDefault();
      acceptFromOutside();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, suggested, taRef]);
  if (isPlanActive && currentProvider?.capabilities?.plan) {
    left.push({
      id: "plan",
      priority: 4,
      content: (
        <NativeChatComposerModeChip
          icon={PencilRuler}
          label={msg("Plan")}
          exitLabel={msg("Exit plan mode")}
          onExit={() => {
            if (legacyPlanPrefix) onChange(value.slice(legacyPlanPrefix.length));
            onTogglePlanMode?.(false);
            focusComposer();
          }}
        />
      ),
    });
  }

  const right: NativeChatComposerControl[] = [];
  if (props.teams && props.onSelectTeam && props.onManageTeams) {
    right.push({
      id: "teams",
      content: (
        <TeamsPicker
          open={picker === "teams"}
          onOpenChange={(open) => setPicker(open ? "teams" : null)}
          teams={props.teams}
          team={props.team}
          role={props.teamRole}
          defaultId={defaultTeamId}
          enabled={orchestrationEnabled}
          onSelect={props.onSelectTeam}
          onManage={props.onManageTeams}
          onNewChat={props.onNewChatWithTeam}
          onOpenCoordinator={props.onOpenTeamCoordinator}
          stale={props.teamTemplateStale}
          deleted={props.teamTemplateDeleted}
          disabled={disabled && !props.teamLocked}
          locked={props.teamLocked}
        />
      ),
    });
  }
  if (!teamSelected) {
    right.push({
      id: "model",
      content: (
        <SessionOptions
          {...props}
          open={picker === "model"}
          onOpenChange={(open) => setPicker(open ? "model" : null)}
          focusComposer={focusComposer}
        />
      ),
    });
  }
  if (currentProvider?.capabilities?.contextWindow && usage && ctxWindow > 0) {
    right.push({
      id: "context",
      priority: 0,
      content: (
        <NativeChatContextUsageRing
          usage={usage}
          onCompact={canCompact ? onCompact : undefined}
        />
      ),
    });
  }
  right.push({
    id: "dictation",
    content: (
      <NativeChatDictationButton
        liveTextRef={liveText}
        disabled={disabled}
        onError={onAttachmentError}
      />
    ),
  });

  const [modifier, setModifier] = useState(false);
  useEffect(() => {
    if (!running) return;
    const update = (event: KeyboardEvent) => setModifier(event.metaKey || event.ctrlKey);
    const clear = () => setModifier(false);
    window.addEventListener("keydown", update);
    window.addEventListener("keyup", update);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", update);
      window.removeEventListener("keyup", update);
      window.removeEventListener("blur", clear);
      clear();
    };
  }, [running]);

  const steerHead = showPrimaryStop && modifier && canSteer && !!queued.length;
  const steering =
    running && canSteer && (modifier && !sendWithModifier ? queueFollowups : !queueFollowups);
  const action = steerHead
    ? "Steer queued"
    : showPrimaryStop
      ? stopping
        ? "Stopping…"
        : teamCoordinator ? "Stop response" : "Stop"
      : steering
        ? "Steer"
        : running
          ? "Queue"
          : "Send";
  const PrimaryIcon = steerHead
    ? CornerDownRight
    : showPrimaryStop
      ? stopping
        ? Loader2
        : Square
      : steering
        ? CornerDownRight
        : running
          ? ListEnd
          : ArrowUp;
  const entries = mentions.length
    ? mentions.map((path) => ({ label: path, detail: "", select: () => void attachFile(path) }))
    : slashMatches.map((command) => ({
        label: command.cmd,
        detail: command.desc,
        select: () => applySlash(command.cmd),
      }));
  if (!mentions.length && slashPrefix && entries.length)
    entries.push({
      label: msg("Manage skills"),
      detail: msg("Settings"),
      select: () => {
        onChange(value.slice(0, value.length - slashPrefix.length));
        openSettingsScreen("skills");
      },
    });

  const replyLabel = reply?.author === "user"
    ? msg("Replying to your message")
    : msg("Replying to {{v0}}", { v0: reply?.agentLabel || currentProvider?.name || msg("Agent") });
  const replySnippet = reply?.text.split(/\r?\n/).find((line) => line.trim()) || msg("Empty message");

  return (
    <section data-composer-field className="@container/composer-field shrink-0 bg-chat-pane">
      <div className={`native-chat-composer-gutter pb-2.5 ${joinedTop ? "pt-0" : "pt-2"}`}>
        <div className="native-chat-composer-stack relative mx-auto w-full max-w-(--chat-content-max-width)">
          {props.needsSignIn && currentProvider && (
            <ChatSignIn key={currentProvider.id} threadId={threadId || undefined} provider={currentProvider} methods={modelCatalog?.authMethods}
              configure={() => props.onOpenSettings?.(currentProvider.id)} report={onAttachmentError} />
          )}
          <QueuedMessages
            queued={queued}
            paused={queuePaused}
            pauseReason={queuePauseReason}
            running={running}
            steerHeadPreview={steerHead}
            joinedTop={joinedTop}
            onEdit={(id, prompt) => updateQueue({ id, prompt })}
            onReorder={(ids) => void updateQueue({ ids })}
            onRemove={onRemoveQueued}
            onSteer={canSteer ? steerQueued : undefined}
            onRetry={onRetryQueued}
            onResume={onResumeQueue}
            onClearAll={onClearQueue}
            onSendAll={onSendAllQueued}
          />
          <div
            data-native-chat-steer-preview={
              steerHead ? "steer-queued" : modifier && running && hasContent ? (steering ? "steer" : "queue") : undefined
            }
            onMouseDown={(event) => {
              if (!disabled && event.button === 0 && event.target === event.currentTarget) {
                event.preventDefault();
                focusComposer();
              }
            }}
            className={`native-chat-composer-card group/composer border border-chat-composer-border bg-chat-composer-surface p-1.5 ${
              joinedTop || queued.length > 0 ? "rounded-b-xl rounded-t-none" : "rounded-xl"
            } ${glowing ? "native-chat-composer-glow" : ""}`}
          >
            <input
              type="file"
              ref={fileInput}
              hidden
              multiple
              onChange={(event) => {
                Array.from(event.target.files || []).forEach(onAttachFile);
                event.target.value = "";
                focusComposer();
              }}
            />

            {attachingSlowly && (
              <div role="status" className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" />{msg("Attaching files…")}
              </div>
            )}
            {reply && (
              <div
                data-native-chat-reply-strip
                role="group"
                aria-label={replyLabel}
                className="mb-1.5 flex min-w-0 items-center gap-1.5 rounded-lg bg-muted/70 py-1 pr-1 pl-2 text-xs text-muted-foreground"
              >
                <Reply aria-hidden className="size-3.5 shrink-0" />
                <span className="max-w-[50%] truncate font-medium">{replyLabel}</span>
                {reply.id && onRevealReply ? (
                  <Hint label={msg("Show the original message")}>
                    <button
                      type="button"
                      aria-label={msg("Show the original message")}
                      className="group/snip flex min-w-0 flex-1 items-center gap-1 rounded-sm text-left hover:text-foreground focus-visible:text-foreground"
                      onClick={() => onRevealReply(reply.id!)}
                    >
                      <span className="truncate group-hover/snip:text-primary group-focus-visible/snip:text-primary">{replySnippet}</span>
                      <ArrowUpRight aria-hidden className="size-3 shrink-0 opacity-70" />
                    </button>
                  </Hint>
                ) : (
                  <span className="min-w-0 flex-1 truncate">
                    {reply.id && <i>{msg("Message unavailable")} · </i>}
                    {replySnippet}
                  </span>
                )}
                <Hint label={msg("Cancel reply")}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={msg("Cancel reply")}
                    onClick={() => { onCancelReply?.(); focusComposer(); }}
                    className="size-6 shrink-0 rounded-md"
                  >
                    <X aria-hidden className="size-3.5" />
                  </Button>
                </Hint>
              </div>
            )}
            {imageAttachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2 px-1 pt-1">
                {imageAttachments.map((img, i) => (
                  <div
                    key={img.id}
                    className="group/img relative size-14 shrink-0 overflow-hidden rounded-lg border border-border bg-muted/40"
                  >
                    {img.previewUrl ? (
                      <button
                        type="button"
                        aria-label={msg("Preview {{v0}}", { v0: img.label })}
                        data-chat-image
                        className="size-full cursor-zoom-in"
                        onClick={() => setPreviewId(img.id)}
                      >
                        <img
                          src={img.previewUrl}
                          alt={img.label}
                          className="size-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="flex size-full items-center justify-center text-3xs text-muted-foreground">
                        #{i + 1}
                      </div>
                    )}
                    <span className="pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-scrim/65 px-1 text-3xs font-medium text-on-scrim">
                      #{i + 1}
                    </span>
                    <button
                      type="button"
                      aria-label={msg("Remove attachment {{v0}}", { v0: img.label })}
                      onClick={() => onRemoveAttachment(img.id)}
                      className="absolute right-0.5 top-0.5 flex size-4 items-center justify-center rounded-full bg-scrim/70 text-on-scrim opacity-0 transition-opacity group-hover/img:opacity-100 focus-visible:opacity-100"
                    >
                      <X className="size-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {separateAttachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2 px-1 pt-1.5">
                {separateAttachments.map((a) => (
                  <NativeChatPromptPill
                    key={a.id}
                    icon={a.mimeType?.startsWith("video/") ? FileVideo : a.mimeType?.startsWith("image/") ? FileImage : File}
                    label={a.label}
                    selected={false}
                    trailing={
                      <button
                        type="button"
                        aria-label={msg("Remove attachment {{v0}}", { v0: a.label })}
                        onClick={() => onRemoveAttachment(a.id)}
                      >
                        <X className="size-3" />
                      </button>
                    }
                  />
                ))}
              </div>
            )}

            {entries.length > 0 && (
              <ComposerSuggestions
                label={mention ? msg("Project files") : msg("Commands and skills")}
                entries={entries}
                selected={slashIdx % entries.length}
                onHighlight={setSlashIdx}
              />
            )}

            {mcpOpen && (
              <div
                ref={mcpRef}
                role="dialog"
                aria-label={msg("MCP servers")}
                className="absolute bottom-full left-0 z-30 mb-1.5 w-72 rounded-xl border border-floating-border bg-floating-surface p-2.5 text-xs shadow-floating"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-medium text-chat-foreground-strong">{msg("MCP servers")}</span>
                  <div className="flex items-center gap-1">
                    {props.onOpenSettings && (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={msg("MCP settings")}
                        onClick={() => {
                          setMcpOpen(false);
                          props.onOpenSettings?.();
                        }}
                      >
                        <Settings className="size-3.5" />
                      </Button>
                    )}
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={msg("Close MCP servers")}
                      onClick={() => setMcpOpen(false)}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                </div>
                {servers.length ? (
                  <ul className="space-y-1">
                    {servers.map((s) => (
                      <li
                        key={s.name}
                        className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-accent/60"
                      >
                        <span className="truncate font-mono">{s.name}</span>
                        <Button
                          size="xs"
                          variant={s.enabled ? "secondary" : "ghost"}
                          onClick={() => {
                            const next = servers.map((item) =>
                              item.name === s.name ? { ...item, enabled: !item.enabled } : item,
                            );
                            void updateSettings({ mcpServers: next });
                          }}
                        >
                          {s.enabled ? msg("Enabled") : msg("Disabled")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">{msg("No MCP servers configured.")}</p>
                )}
              </div>
            )}

            <div
              onPasteCapture={(e) => {
                const pasted = Array.from(e.clipboardData.files);
                if (pasted.length) {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!disabled) pasted.forEach(onAttachFile);
                }
              }}
              onKeyDownCapture={(e) => {
                if (e.defaultPrevented || e.nativeEvent.isComposing || disabled) return;
                if (
                  e.key === "Escape" &&
                  document.querySelector(
                    '[data-state="open"][role="dialog"], [data-state="open"][role="menu"]',
                  )
                )
                  return;
                if (e.key === "Escape" && (mentions.length || slashMatches.length)) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDismissed(value);
                  return;
                }
                if (e.key === "Escape" && mcpOpen) {
                  e.preventDefault();
                  e.stopPropagation();
                  setMcpOpen(false);
                  return;
                }
                if (
                  e.key === "Enter" &&
                  (e.metaKey || e.ctrlKey) &&
                  (e.shiftKey || !value) &&
                  queued[0] &&
                  queued[0].state !== "sending" &&
                  canSteer
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  void updateQueue({ id: queued[0].id }, "queue/steer");
                  return;
                }
                if (
                  (e.key === "ArrowUp" || e.key === "ArrowDown") &&
                  !value.includes("\n") &&
                  (!value || historyIndex.current >= 0)
                ) {
                  const state = useThreadsStore.getState();
                  const history = (state.itemIdsByThread[threadId] || [])
                    .map((id) => state.itemsById[id])
                    .filter((it) => it && !it.preview && it.kind === "user_message")
                    .reverse();
                  if (history.length) {
                    e.preventDefault();
                    e.stopPropagation();
                    historyIndex.current = Math.max(
                      -1,
                      Math.min(history.length - 1, historyIndex.current + (e.key === "ArrowUp" ? 1 : -1)),
                    );
                    onChange(
                      historyIndex.current < 0
                        ? ""
                        : (history[historyIndex.current]?.payload as MessagePayload | undefined)
                            ?.text || "",
                    );
                    return;
                  }
                }
                if (
                  !entries.length &&
                  !value.slice(legacyPlanPrefix.length) &&
                  promptSuggestion &&
                  !running &&
                  !e.shiftKey &&
                  !e.altKey &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  (e.key === "Tab" || e.key === "ArrowRight")
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  acceptSuggestion();
                  return;
                }
                if (
                  entries.length &&
                  !e.shiftKey &&
                  ["Tab", "Enter", "ArrowDown", "ArrowUp"].includes(e.key)
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    const delta = e.key === "ArrowDown" ? 1 : -1;
                    setSlashIdx((index) => (index + delta + entries.length) % entries.length);
                  } else {
                    entries[slashIdx % entries.length].select();
                  }
                  return;
                }
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  (!sendWithModifier || e.metaKey || e.ctrlKey)
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  submit(!sendWithModifier && (e.ctrlKey || e.metaKey));
                }
              }}
            >
              <NativeChatPromptEditor
                placeholder={props.createLabel ? msg("What to do in all repositories") : !repo ? msg("Ask a question or attach a file") : props.hasMessages === false ? msg("Describe a task or add a file with @") : undefined}
                value={value.slice(legacyPlanPrefix.length)}
                inputRef={taRef}
                liveTextRef={liveText}
                disabled={disabled}
                skills={skills}
                files={files}
                images={images}
                promptSuggestion={running ? "" : promptSuggestion}
                onAcceptSuggestion={acceptSuggestion}
                onChange={(text) => {
                  historyIndex.current = -1;
                  setSlashIdx(0);
                  setDismissed(null);
                  onChange(legacyPlanPrefix + text);
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <NativeChatComposerToolbar
                left={left}
                right={right}
                focusComposer={focusComposer}
                primary={
                  <div className="flex items-center gap-1">
                    {running && hasContent && (
                      <Hint label={stopping ? msg("Stopping…") : msg(teamCoordinator ? "Stop response" : "Stop the agent")} keys="escape">
                        <NativeChatComposerPrimaryButton
                          variant="secondary"
                          aria-label={stopping ? msg("Stopping") : msg(teamCoordinator ? "Stop response" : "Stop")}
                          disabled={stopping}
                          focusComposer={focusComposer}
                          onClick={(event) => {
                            if (event.detail > 1) return;
                            onStop();
                          }}
                        >
                          {stopping ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Square className="size-3.5 fill-current" />
                          )}
                        </NativeChatComposerPrimaryButton>
                      </Hint>
                    )}
                    {props.createLabel ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={attaching || missingAttachment || !props.createReady || disabled || props.needsSignIn}
                        onClick={() => (hasContent ? submit() : props.onSend(""))}
                      >
                        {props.createLabel}
                      </Button>
                    ) : <Hint label={msg(action)}>
                      <NativeChatComposerPrimaryButton
                        variant={showPrimaryStop ? "secondary" : "default"}
                        aria-label={msg(action)}
                        disabled={
                          showPrimaryStop ? stopping : attaching || missingAttachment || !hasContent || disabled || props.needsSignIn
                        }
                        focusComposer={focusComposer}
                        onClick={(event) => {
                          if (event.detail > 1) return;
                          if (steerHead) void updateQueue({ id: queued[0].id }, "queue/steer");
                          else if (showPrimaryStop) onStop();
                          else submit(!sendWithModifier && (event.ctrlKey || event.metaKey));
                        }}
                      >
                        <PrimaryIcon
                          className={
                            showPrimaryStop
                              ? stopping
                                ? "size-3.5 animate-spin"
                                : "size-3.5 fill-current"
                              : "size-4"
                          }
                        />
                      </NativeChatComposerPrimaryButton>
                    </Hint>}
                  </div>
                }
              />
            </div>
          </div>
        </div>
      </div>

      {previewIndex >= 0 && (
        <ChatImageViewer images={previews} start={previewIndex} onAddNotes={props.onAddNotes} onClose={() => setPreviewId(undefined)} />
      )}
    </section>
  );
}
