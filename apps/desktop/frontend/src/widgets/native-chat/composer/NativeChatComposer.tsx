import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUp,
  CornerDownRight,
  File,
  FileImage,
  FileVideo,
  ListEnd,
  Loader2,
  PencilRuler,
  Plus,
  Settings,
  Square,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/Hint";
import { QueuedMessages } from "./QueuedMessages";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { chatCommands } from "./model/slash-commands";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { MessagePayload } from "../../../entities/session/model/types";
import { availableModes, normalizeMode } from "../../../entities/harness/model/types";
import { api } from "../../../shared/api/client";
import {
  attachLocalFile,
  attachProjectPath,
  isStoredFileAttachment,
} from "./model/attachments";
import {
  formatNativeChatFileReference,
  formatNativeChatImageReference,
} from "./model/file-references";
import { NativeChatComposerToolbar, type NativeChatComposerControl } from "./NativeChatComposerToolbar";
import { NativeChatComposerPrimaryButton } from "./NativeChatComposerPrimaryButton";
import { NativeChatComposerModeChip } from "./NativeChatComposerModeChip";
import { NativeChatContextUsageRing } from "./NativeChatContextUsageRing";
import { NativeChatPromptEditor } from "./NativeChatPromptEditor";
import { NativeChatPromptPill } from "./NativeChatPromptPill";
import { ChatSignIn } from "./ChatSignIn";
import { SessionOptions } from "./SessionOptions";
import { NativeChatDictationButton } from "./NativeChatDictationButton";
import { PermissionPicker } from "./PermissionPicker";
import type { NativeChatComposerProps } from "./model/types";
import "./composer.css";

export function NativeChatComposer(props: NativeChatComposerProps) {
  const language = useLanguage();
  const {
    threadId,
    repo,
    workspaceId,
    value,
    onChange,
    promptSuggestion = "",
    onAttach,
    onAttachmentError,
    onSend,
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

  const [attachOpen, setAttachOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const localInputRef = useRef<HTMLElement>(null);
  const taRef = props.inputRef ?? localInputRef;
  const insertDictatedText = useRef<((text: string) => boolean) | null>(null);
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
    enabled: Boolean(repo && mention),
    queryFn: ({ signal }) =>
      api<string[]>("project/files", { repo, workspaceId, path: prefix }, signal),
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
  const imageAttachments = attachments.filter((a) => a.kind === "image");
  const images = new Set(
    imageAttachments.map((_, i) => formatNativeChatImageReference(i + 1)),
  );
  const separateAttachments = attachments.filter(
    (a) => a.kind !== "image" && a.kind !== "file" && a.kind !== "folder",
  );

  async function attachFile(path: string, fromMention = true) {
    await attachProjectPath(path, {
      repo,
      workspaceId,
      mentionPrompt: fromMention ? value : undefined,
      onAttach: (file, mentionPrompt) => {
        onAttach(file, mentionPrompt);
        taRef.current?.focus();
      },
      onError: onAttachmentError,
    });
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

  const availableSlashCommands = useMemo(
    () =>
      chatCommands(
        currentProvider?.kind || "",
        !!currentProvider?.capabilities?.plan,
        canCompact,
        hasMessages,
        running,
        hasHandoffTarget,
      ),
    [currentProvider, canCompact, hasMessages, running, hasHandoffTarget],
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

  async function attachLocal(file: File) {
    await attachLocalFile(file, {
      inlineImages: Boolean(currentProvider?.capabilities?.images),
      onAttach,
      onError: onAttachmentError,
    });
  }

  function applySlash(cmd: string) {
    if (cmd === "/mcp") {
      onChange("");
      setMcpOpen(true);
      return;
    }
    if (cmd === "/model") {
      onChange("");
      setModelOpen(true);
      return;
    }
    if (cmd === "/plan" && currentProvider?.capabilities?.plan && onTogglePlanMode) {
      onChange("");
      onTogglePlanMode(true);
      requestAnimationFrame(() => taRef.current?.focus());
      return;
    }
    if (["/clear", "/fork", "/btw", "/side", "/handoff"].includes(cmd)) {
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
    if (props.needsSignIn) return;
    const trimmed = value.trim();
    if (!trimmed && imageAttachments.length === 0 && !attachments.some(isStoredFileAttachment)) return;
    const lower = trimmed.toLowerCase();
    if (lower === "/mcp") {
      onChange("");
      setMcpOpen(true);
      return;
    }
    if (lower === "/model") {
      onChange("");
      setModelOpen(true);
      return;
    }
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
    if (busy) {
      const wantSteer = alternate ? queueFollowups : !queueFollowups;
      onQueue(trimmed, canSteer && wantSteer ? "steer" : "queue");
      return;
    }
    onSend(trimmed);
  }

  const finishAttach = (action: () => void) => {
    setAttachOpen(false);
    action();
  };
  const hasExtraAttachOptions = Boolean(
    props.onAttachDiff || (props.commentCount && props.onAttachComments),
  );
  const attach = hasExtraAttachOptions ? (
    <Popover open={attachOpen} onOpenChange={setAttachOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={msg("Attach file")} disabled={disabled}>
          <Plus className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="flex w-max min-w-56 flex-col items-stretch p-1">
        <Button variant="ghost" size="menu" className="justify-start whitespace-nowrap" onClick={() => finishAttach(() => fileInput.current?.click())}>{msg("Attach file or image…")}</Button>
        {props.onAttachDiff && (
          <Button variant="ghost" size="menu" className="justify-start whitespace-nowrap" onClick={() => finishAttach(props.onAttachDiff!)}>{msg("Current diff")}</Button>
        )}
        {!!props.commentCount && props.onAttachComments && (
          <Button variant="ghost" size="menu" className="justify-start whitespace-nowrap" onClick={() => finishAttach(props.onAttachComments!)}>{msg("Review comments")}</Button>
        )}
      </PopoverContent>
    </Popover>
  ) : (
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
      content: (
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

  const right: NativeChatComposerControl[] = [
    {
      id: "model",
      content: (
        <SessionOptions
          {...props}
          disabled={disabled}
          open={modelOpen}
          onOpenChange={setModelOpen}
          focusComposer={focusComposer}
        />
      ),
    },
  ];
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
        inputRef={taRef}
        insertTextRef={insertDictatedText}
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
        : "Stop"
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

  return (
    <section data-composer-field className="@container/composer-field shrink-0 bg-chat-pane">
      <div className={`native-chat-composer-gutter pb-4 ${joinedTop ? "pt-0" : "pt-2"}`}>
        <div className="relative mx-auto w-full max-w-(--chat-content-max-width)">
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
            className={`native-chat-composer-card group/composer border border-chat-composer-border bg-chat-composer-surface p-1.5 shadow-xs ${
              joinedTop ? "rounded-b-xl rounded-t-none" : "rounded-xl"
            } ${glowing ? "native-chat-composer-glow" : ""}`}
          >
            <input
              type="file"
              ref={fileInput}
              hidden
              multiple
              onChange={(event) => {
                Array.from(event.target.files || []).forEach((file) => void attachLocal(file));
                event.target.value = "";
                focusComposer();
              }}
            />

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
                        className="size-full"
                        onClick={() => setLightbox(img.previewUrl!)}
                      >
                        <img
                          src={img.previewUrl}
                          alt={img.label}
                          className="size-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="flex size-full items-center justify-center text-[10px] text-muted-foreground">
                        #{i + 1}
                      </div>
                    )}
                    <span className="pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[9px] font-medium text-white">
                      #{i + 1}
                    </span>
                    <button
                      type="button"
                      aria-label={msg("Remove attachment {{v0}}", { v0: img.label })}
                      onClick={() => onRemoveAttachment(img.id)}
                      className="absolute right-0.5 top-0.5 flex size-4 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity group-hover/img:opacity-100 focus-visible:opacity-100"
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
              <div
                role="listbox"
                aria-label={mention ? msg("Project files") : msg("Commands and skills")}
                className="absolute inset-x-0 bottom-full z-30 mb-1 flex max-h-60 flex-col gap-0.5 overflow-y-auto rounded-md border border-floating-border bg-floating-surface p-1 shadow-floating"
              >
                {entries.map((entry, i) => (
                  <button
                    key={entry.label}
                    role="option"
                    aria-selected={i === slashIdx % entries.length}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setSlashIdx(i)}
                    onClick={entry.select}
                    className="flex items-center gap-2 rounded-sm px-2 py-1 text-left text-sm aria-selected:bg-accent"
                  >
                    <span className="truncate font-mono">{entry.label}</span>
                    <span className="truncate text-xs text-muted-foreground">{entry.detail}</span>
                  </button>
                ))}
              </div>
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
                  if (!disabled) pasted.forEach((file) => void attachLocal(file));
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
                  onChange(legacyPlanPrefix + promptSuggestion);
                  focusComposer();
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
                value={value.slice(legacyPlanPrefix.length)}
                inputRef={taRef}
                insertTextRef={insertDictatedText}
                disabled={disabled}
                skills={skills}
                files={files}
                images={images}
                promptSuggestion={running ? "" : promptSuggestion}
                onAcceptSuggestion={() => {
                  if (!promptSuggestion || disabled || running) return;
                  onChange(legacyPlanPrefix + promptSuggestion);
                  focusComposer();
                }}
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
                      <Hint label={stopping ? msg("Stopping…") : msg("Stop the agent")} keys="escape">
                        <NativeChatComposerPrimaryButton
                          variant="secondary"
                          aria-label={stopping ? msg("Stopping") : msg("Stop")}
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
                    <Hint label={msg(action)}>
                      <NativeChatComposerPrimaryButton
                        variant={showPrimaryStop ? "secondary" : "default"}
                        aria-label={msg(action)}
                        disabled={
                          showPrimaryStop ? stopping : !hasContent || disabled || props.needsSignIn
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
                    </Hint>
                  </div>
                }
              />
            </div>
          </div>
        </div>
      </div>

      {lightbox && (
        <div
          role="dialog"
          aria-label={msg("Image preview")}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
          onClick={() => setLightbox(null)}
        >
          <img
            src={lightbox}
            alt={msg("Attachment preview")}
            className="max-h-[85vh] max-w-[90vw] rounded-lg shadow-xl"
          />
        </div>
      )}
    </section>
  );
}
