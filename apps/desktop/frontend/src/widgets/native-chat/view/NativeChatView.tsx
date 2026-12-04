import "./pane.css";
import { NativeChatPromptCard } from "../transcript/NativeChatPromptCard";
import {
  apply,
  currentLayout,
  makeTab,
} from "../../../entities/workspace-layout/model/tabs-store";
import { WorkspaceDialog } from "../../../shared/ui/ActionDialog";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useShallow } from "zustand/react/shallow";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, X, MessageSquarePlus, SquareTerminal, SquareSplitVertical, Settings } from "lucide-react";
import type { ChatPaneActions } from "../../tab-group/WorkspaceTabs";
import { Hint } from "../../../shared/ui/Hint";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "../../../shared/ui/dropdown-menu";
import { isAntigravity } from "../../../entities/provider/model/types";
import { api } from "../../../shared/api/client";
import {
  modelControls,
  useReadyProvidersModelsQueries,
} from "../../../shared/api/query-client";
import { registerFocusHandler } from "../../../shared/commands";
import {
  routedThreadId,
  useRouterStore,
} from "../../../shared/router/hash-router";
import type { Provider } from "../../../entities/provider/model/types";
import {
  normalizeMode,
  type AttachmentChip,
} from "../../../entities/harness/model/types";
import type {
  Attachment,
  Thread,
  ThreadSnapshot,
} from "../../../entities/session/model/types";
import {
  selectRepoThreads,
  selectThreadSnapshot,
  useThreadsStore,
} from "../../../entities/session/model/threads-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import {
  useReviewStore,
  type ReviewContext,
  type ReviewScope,
} from "../../../entities/diff/model/review-store";
import { Workers } from "../composer/Workers";
import {
  formatNativeChatFileReference,
  mentionedFileTokens,
} from "../composer/model/file-references";
import type { FollowupDelivery } from "../composer/model/types";
import { NativeChatComposer } from "../composer/NativeChatComposer";
import { NativeChatMessageList } from "../transcript/NativeChatMessageList";
import { agentLabel } from "../transcript/NativeChatEmptyState";

export type { ReviewScope };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
function scopeFromThread(
  t: Pick<Thread, "repo" | "worktree" | "branch" | "baseCommit">,
): ReviewScope {
  return {
    repo: t.repo,
    worktreePath: t.worktree || undefined,
    worktreeBranch: t.branch || undefined,
    baseCommit: t.baseCommit || undefined,
  };
}

export function NativeChatView({
  repo,
  threadId,
  focused = true,
  paneActions,
  visible,
  feedback,
  commentCount = 0,
  onReview,
  reviewContext,
  providers,
  onSetup,
  onOpenFile,
}: {
  repo: string;
  visible: boolean;
  threadId?: string;
  focused?: boolean;
  paneActions?: ChatPaneActions;
  feedback: string;
  commentCount?: number;
  onReview: (path?: string, scope?: ReviewScope) => void;
  reviewContext?: ReviewContext | null;
  providers: Provider[];
  onSetup: (id?: string) => void;
  onOpenFile?: (path: string) => void;
}) {
  const id = useThreadsStore((s) => threadId ?? s.activeThreadId);
  const loading = useThreadsStore((s) =>
    threadId
      ? !s.itemIdsByThread[threadId] && !s.agentError
      : s.activeThreadLoading,
  );
  const error = useThreadsStore((s) => s.agentError);
  const {
    setActiveThreadId,
    setAgentError: setError,
    loadThread,
    hydrateSnapshot,
    getDraft,
    setDraft,
    clearDraft,
  } = useThreadsStore.getState();
  const repoLoaded = useThreadsStore((s) => s.loadedRepos[repo]);
  const userSelected = useThreadsStore((s) => s.selectedByUserByRepo[repo]);
  const settings = useSettingsStore((s) => s.settings);
  const routeThreadId = useRouterStore((s) => routedThreadId(s.route));
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const setAgentScope = useReviewStore((s) => s.setAgentScope);

  const threads = useThreadsStore(
    useShallow((s) => selectRepoThreads(s, repo)),
  );
  const currentThread = useThreadsStore((s) => s.threadsById[id] || null);
  const readOnly = Boolean(currentThread?.outcome);
  const approvals = useThreadsStore(
    useShallow((s) =>
      (s.approvalIdsByThread[id] || []).map((k) => s.approvalsById[k]),
    ),
  );
  const turns = useThreadsStore(
    useShallow((s) => (s.turnIdsByThread[id] || []).map((k) => s.turnsById[k])),
  );
  const checkpoints = useThreadsStore(
    useShallow((s) =>
      (s.checkpointIdsByThread[id] || []).map((k) => s.checkpointsById[k]),
    ),
  );
  const queue = useThreadsStore((s) => s.queueByThread[id]);
  const hydrated = useThreadsStore((s) => !!s.itemIdsByThread[id]);
  const hasMessages = useThreadsStore((s) =>
    Boolean(s.itemIdsByThread[id]?.length),
  );
  const unreadSeq = useThreadsStore((s) =>
    s.threadsById[id]?.unread ? s.seqByThread[id] : 0,
  );
  useEffect(() => {
    if (!id || !visible || !focused || !currentThread?.unread || !unreadSeq)
      return;
    const seq = unreadSeq;
    const markRead = () => {
      if (!document.hasFocus()) return;
      void api("thread/read", { id, readSeq: seq })
        .then(() => {
          useThreadsStore.setState((s) => {
            const t = s.threadsById[id];
            return t && (s.seqByThread[id] || 0) <= seq
              ? {
                  threadsById: {
                    ...s.threadsById,
                    [id]: { ...t, unread: false },
                  },
                }
              : {};
          });
        })
        .catch(() => {});
    };
    markRead();
    window.addEventListener("focus", markRead);
    return () => window.removeEventListener("focus", markRead);
  }, [id, visible, focused, currentThread?.unread, unreadSeq]);
  const routeWorkspace = useRouterStore((s) =>
    s.route.screen === "workspaces" ? s.route.workspaceId : undefined,
  );
  const checkout = useWorkspacesStore(
    (s) => s.byId[currentThread?.workspaceId || routeWorkspace || ""],
  );
  const worktreePath =
    checkout?.kind === "worktree"
      ? checkout.path
      : currentThread?.worktree || undefined;
  const worktreeBranch = checkout?.branch || currentThread?.branch || undefined;
  const baseCommit =
    checkout?.baseRef || currentThread?.baseCommit || undefined;

  const draft = useThreadsStore(useShallow((s) => s.getDraft(repo, id)));
  const { prompt, attachment, route } = draft;
  const queued = useMemo(
    () => (queue || []).map((q) => ({ id: q.id, text: q.prompt })),
    [queue],
  );
  const [handoff, setHandoff] = useState(false);
  const [busy, setBusy] = useState(false);
  const promptInput = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!focused) return;
    return registerFocusHandler("composer", () => promptInput.current?.focus());
  }, [focused]);

  useEffect(() => {
    if (!focused) return;
    setAgentScope({ repo, worktreePath, worktreeBranch, baseCommit });
  }, [focused, repo, worktreePath, worktreeBranch, baseCommit, setAgentScope]);

  useEffect(() => {
    if (threadId || !repo) return;
    if (!repoLoaded) return;
    if (routeThreadId || routeWorkspace) return;
    const activeBelongsToRepo = Boolean(id && currentThread?.repo === repo);
    if (activeBelongsToRepo) return;
    if (id && currentThread && currentThread.repo !== repo) {
      setActiveThreadId("");
      return;
    }
    if (!id && threads.length > 0 && !userSelected) {
      const existingDraft = getDraft(repo, "");
      if (!existingDraft.prompt.trim()) {
        setActiveThreadId(threads[0].id);
      }
    }
  }, [
    repo,
    id,
    threads,
    threadId,
    repoLoaded,
    currentThread,
    userSelected,
    routeThreadId,
    routeWorkspace,
    setActiveThreadId,
    getDraft,
  ]);

  useEffect(() => {
    if (!id) return;
    if (hydrated) return;
    void loadThread(id);
  }, [id, hydrated, loadThread]);

  const waitingApproval = currentThread?.status === "waiting_approval";
  const paused = currentThread?.status === "paused";
  const running =
    currentThread?.status === "running" ||
    currentThread?.status === "starting" ||
    waitingApproval;
  const isolated = Boolean(worktreePath);
  const workspace =
    checkout?.path ||
    currentThread?.workspacePath ||
    currentThread?.worktree ||
    (id || !isolated ? repo : "");
  const active = threads.find(
    (s) =>
      (s.status === "running" ||
        s.status === "starting" ||
        s.status === "waiting_approval") &&
      workspace &&
      (s.workspacePath || s.worktree || s.repo) === workspace,
  );
  const providerID =
    route?.provider || currentThread?.provider || settings.provider;
  const project = useProjectsStore((s) =>
    Object.values(s.byId).find((p) => p.path === repo),
  );
  const [trustPrompt, setTrustPrompt] = useState<{
    text: string;
    queue: boolean;
    delivery?: FollowupDelivery;
    attachments?: Attachment[];
  } | null>(null);
  const currentProvider = providers.find((p) => p.id === providerID);
  const profileModel = currentProvider?.model || "";
  const selectedModel =
    route?.model !== undefined
      ? route.model || profileModel
      : (currentThread?.provider === providerID && currentThread.model) ||
        profileModel;
  const modelCatalog = useReadyProvidersModelsQueries(
    providers,
    workspace || repo,
  );
  const ready = currentProvider?.ready && !modelCatalog.modelAuthNeeded[providerID];

  const turnSettings = { ...currentThread?.settings, ...draft.settings };
  const permissionProvider =
    modelCatalog.catalogs[providerID]?.claudeAuto &&
    currentProvider?.capabilities
      ? {
          ...currentProvider,
          capabilities: {
            ...currentProvider.capabilities,
            modes: ["ask", "accept-edits", "auto", "full-access", "own"],
          },
        }
      : currentProvider;
  const permissionMode = normalizeMode(
    turnSettings.mode ||
      settings.agentPermissionOverrides[providerID] ||
      settings.agentPermissionDefault,
    permissionProvider,
  );
  const catalog = modelCatalog.catalogs[providerID];
  const codex = currentProvider?.kind === "codex";
  const isAntigravityAgent = currentProvider && isAntigravity(currentProvider);
  const controls = modelControls(
    currentProvider,
    catalog,
    selectedModel,
    turnSettings.effort || currentProvider?.effort || (isAntigravityAgent ? "" : settings.effort),
  );
  const catalogPending =
    codex && !catalog && modelCatalog.loadingModels[providerID];
  const turnModel = codex && controls.model ? controls.model : route?.model;
  const keepThreadSettings =
    codex &&
    !catalog &&
    currentThread?.provider === providerID &&
    selectedModel === currentThread.model;
  const effectiveEffort =
    isAntigravityAgent && !turnSettings.effort && !currentProvider.effort
      ? undefined
      : controls.effort ?? (keepThreadSettings ? turnSettings.effort : undefined);
  const requestedTier = turnSettings.serviceTier || controls.defaultTier;
  const serviceTier = controls.tiers.some((tier) => tier.id === requestedTier)
    ? requestedTier
    : "default";
  let sendTier: string | undefined;
  if (keepThreadSettings) sendTier = turnSettings.serviceTier;
  else if (controls.tiers.length || (codex && turnSettings.serviceTier))
    sendTier = serviceTier;
  function updatePrompt(value: string) {
    const current = getDraft(repo, id);
    const previous = mentionedFileTokens(current.prompt);
    const next = mentionedFileTokens(value);
    const attachments = current.attachments?.filter((a) => {
      if (!a.path || (a.kind !== "file" && a.kind !== "folder")) return true;
      const token = formatNativeChatFileReference(a.path);
      return !previous.has(token) || next.has(token);
    });
    setDraft(repo, id, { ...current, prompt: value, attachments });
  }

  function selectProviderModel(nextProvider: string, nextModel: string) {
    if (nextProvider !== providerID) {
      void updateSettings({ provider: nextProvider });
    }
    setDraft(repo, id, {
      ...draft,
      route: { provider: nextProvider, model: nextModel },
    });
  }

  const canAttachDiff = !!reviewContext?.diff && !!reviewContext.path;
  const attachments = useMemo<Attachment[]>(
    () => [
      ...(attachment
        ? [
            {
              kind: "diff",
              path: attachment.path,
              label: attachment.comparison,
              content: attachment.diff,
            },
          ]
        : []),
      ...(draft.attachments || []),
    ],
    [attachment, draft.attachments],
  );

  function addAttachment(value: Attachment, mentionPrompt?: string) {
    const current = getDraft(repo, id);
    const rest = (current.attachments || []).filter(
      (a) =>
        a.kind !== value.kind ||
        a.path !== value.path ||
        a.label !== value.label,
    );
    const prompt =
      mentionPrompt === current.prompt
        ? current.prompt.replace(
            /@[^\s@]*$/,
            () =>
              formatNativeChatFileReference(value.path || value.label || "") +
              " ",
          )
        : current.prompt;
    setDraft(repo, id, { ...current, prompt, attachments: [...rest, value] });
  }

  async function changeHistory(turnId: string, fork: boolean, text?: string) {
    if (!currentThread?.workspaceId || !turns.length) return;
    try {
      const result = await api<ThreadSnapshot>(
        fork ? "thread/fork" : "thread/rewind",
        { id, turnId, latestTurnId: turns.at(-1)?.id },
      );
      hydrateSnapshot(result);
      if (fork) {
        const ws = currentThread.workspaceId;
        const layout = currentLayout(ws);
        if (!layout) return;
        if (text?.trim())
          setDraft(repo, result.thread.id, {
            prompt: text.trim(),
            attachment: null,
          });
        const group = layout.activeGroupId;
        const tab = makeTab(
          ws,
          group,
          "agent-session",
          result.thread.id,
          result.thread.title,
        );
        apply(ws, { type: "open", tab });
        apply(ws, {
          type: "split",
          group,
          direction: "horizontal",
          newGroup: crypto.randomUUID(),
          id: tab.id,
        });
      } else {
        updatePrompt(text || "");
        promptInput.current?.focus();
      }
    } catch (e) {
      setError(message(e));
    }
  }

  const start = useCallback(
    async (
      text = prompt,
      allowWhileRunning = false,
      retryAttachments?: Attachment[],
      trusted = false,
      delivery?: FollowupDelivery,
    ) => {
      if (
        readOnly ||
        !repo ||
        !text.trim() ||
        busy ||
        loading ||
        catalogPending
      )
        return;
      if (!allowWhileRunning && active) return;
      if (!ready) {
        onSetup(currentProvider?.id);
        return;
      }
      if (
        !trusted &&
        settings.agentWorkspaceTrustEnabled &&
        (currentProvider?.kind === "claude" ||
          currentProvider?.kind === "codex") &&
        project?.agentTrust !== "trusted"
      ) {
        setTrustPrompt({
          text,
          queue: allowWhileRunning,
          delivery,
          attachments: retryAttachments,
        });
        return;
      }
      setBusy(true);
      setError("");
      try {
        const chatId =
          id ||
          (checkout &&
            (
              await api<Thread>("chat/create", {
                workspaceId: checkout.id,
                provider: providerID,
                title: "New chat",
              })
            ).id);
        const next = await api<ThreadSnapshot>("thread/send", {
          repo,
          id: chatId,
          provider: providerID,
          model: turnModel,
          prompt: text.trim(),
          attachments: retryAttachments ?? attachments,

          settings: {
            mode: permissionMode,
            effort: effectiveEffort,
            serviceTier: sendTier,
          },
        });
        hydrateSnapshot(next);
        if (
          allowWhileRunning &&
          (delivery === "steer" ||
            (!delivery && !settings.chatQueueFollowups)) &&
          ["codex", "claude", "fake"].includes(currentProvider?.kind || "")
        ) {
          if (next.queuedId)
            await api("queue/steer", {
              threadId: next.thread.id,
              id: next.queuedId,
            });
        }
        if (!retryAttachments) clearDraft(repo, id);
        if (!allowWhileRunning) {
          setActiveThreadId(next.thread.id, true, repo);
          useRouterStore
            .getState()
            .navigate(
              { screen: "workspaces", threadId: next.thread.id },
              { replace: true },
            );
        }
      } catch (e) {
        setError(message(e));
      } finally {
        setBusy(false);
      }
    },
    [
      repo,
      readOnly,
      prompt,
      busy,
      loading,
      active,
      ready,
      onSetup,
      currentProvider,
      attachments,
      turnSettings.mode,
      effectiveEffort,
      sendTier,
      id,
      providerID,
      turnModel,
      catalogPending,
      checkout,
      permissionMode,
      project,
      settings.agentWorkspaceTrustEnabled,
      settings.chatQueueFollowups,
      hydrateSnapshot,
      clearDraft,
      setActiveThreadId,
      setError,
    ],
  );

  const continuePaused = useCallback(async () => {
    if (readOnly || !id || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await api<ThreadSnapshot>("thread/continue", { id });
      hydrateSnapshot(next);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, [id, busy, hydrateSnapshot, setError, readOnly]);

  function attachCurrentDiff() {
    if (!reviewContext?.diff || !reviewContext.path) return;
    setDraft(repo, id, { ...draft, attachment: reviewContext });
    requestAnimationFrame(() => promptInput.current?.focus());
  }

  function removeAttachedDiff() {
    setDraft(repo, id, { ...draft, attachment: null });
  }

  const pendingApproval = approvals.find((a) => a.status === "pending") || null;

  const respondApproval = useCallback(
    async (approvalId: string, decision: string) => {
      if (readOnly) return;
      try {
        await api("approval/respond", { id: approvalId, decision });
        if (decision === "always")
          void useSettingsStore.getState().loadSettings();
      } catch (e) {
        setError(message(e));
      }
    },
    [setError, readOnly],
  );

  function select(t: Thread | null) {
    setError("");
    const targetId = t?.id || "";
    setActiveThreadId(targetId, true, repo);
    useRouterStore
      .getState()
      .navigate(
        targetId
          ? { screen: "workspaces", threadId: targetId }
          : { screen: "workspaces" },
      );
  }

  return (
    <div className="relative flex h-full min-h-0 min-w-0 w-full" data-chat-thread={id} hidden={!visible}>
      {handoff && (
        <WorkspaceDialog label="Hand off chat…" onDismiss={() => setHandoff(false)}>
          <div className="modal-head">
            <h2>Hand off chat…</h2>
          </div>
          <div className="modal-body flex flex-col gap-1">
            {providers
              .filter((p) => p.id !== currentThread?.provider)
              .map((p) => (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  key={p.id}
                  onClick={async () => {
                    if (!checkout || busy) return;
                    setBusy(true);
                    try {
                      const snap = await api<ThreadSnapshot>("thread/handoff", {
                        id,
                        provider: p.id,
                      });
                      hydrateSnapshot(snap);
                      const layout = currentLayout(checkout.id);
                      if (layout)
                        apply(checkout.id, {
                          type: "open",
                          tab: makeTab(
                            checkout.id,
                            layout.activeGroupId,
                            "agent-session",
                            snap.thread.id,
                            snap.thread.title,
                          ),
                        });
                      setHandoff(false);
                    } catch (e) {
                      setError(message(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {p.name}
                </button>
              ))}
          </div>
        </WorkspaceDialog>
      )}
      {trustPrompt && (
        <WorkspaceDialog label="Trust this project?" onDismiss={() => setTrustPrompt(null)}>
          <div className="modal-head">
            <h2>Trust this project?</h2>
          </div>
          <div className="modal-body">Agents can load project settings and hooks from {repo}.</div>
          <div className="modal-foot">
            {["denied", "trusted"].map((choice) => (
              <button
                key={choice}
                className="btn"
                onClick={async () => {
                  try {
                    const id = project?.id || (await api<{ id: string }>("project/add", { path: repo })).id;
                    await api("project/update", {
                      id,
                      patch: { agentTrust: choice },
                    });
                    setTrustPrompt(null);
                    if (choice === "trusted")
                      await start(
                        trustPrompt.text,
                        trustPrompt.queue,
                        trustPrompt.attachments,
                        true,
                        trustPrompt.delivery,
                      );
                  } catch (error) {
                    setTrustPrompt(null);
                    setError(message(error));
                  }
                }}
              >
                {choice === "trusted" ? "Trust" : "Don't trust"}
              </button>
            ))}
          </div>
        </WorkspaceDialog>
      )}
      <div
        data-native-chat-root="true"
        data-native-chat-working={running}
        data-chat-width={settings.chatWidth}
        tabIndex={-1}
        className="native-chat-appearance relative flex h-full min-h-0 w-full flex-col bg-chat-canvas focus:outline-none [container-type:size]"
      >
        {paneActions && (
          <div className="chat-pane-actions" role="toolbar" aria-label="Chat actions">
            {focused && !readOnly && providers.some((provider) => provider.id !== providerID) && (
              <Hint label="Hand off to agent">
                <button
                  aria-label="Hand off to agent"
                  disabled={!id || !hasMessages || busy || running}
                  onClick={() => setHandoff(true)}
                >
                  <MessageSquarePlus />
                </button>
              </Hint>
            )}
            {["claude", "codex"].includes(currentProvider?.kind ?? "") && (
              <Hint label="Continue in terminal">
                <button
                  aria-label="Continue in terminal"
                  disabled={!hasMessages || busy || running}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await paneActions.forkTerminal();
                    } catch (e) {
                      setError(message(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <SquareTerminal />
                </button>
              </Hint>
            )}
            <Hint label="Split right">
              <button
                aria-label="Split right"
                disabled={!paneActions.splitRight}
                onClick={paneActions.splitRight}
              >
                <SquareSplitVertical />
              </button>
            </Hint>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button aria-label="Chat settings" title="Chat settings">
                  <Settings />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Width</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={settings.chatWidth}
                  onValueChange={(value) => {
                    if (value === "comfortable" || value === "wide" || value === "full")
                      void updateSettings({ chatWidth: value }).catch((e) => setError(message(e)));
                  }}
                >
                  {(["Comfortable", "Wide", "Full"] as const).map((label) => (
                    <DropdownMenuRadioItem key={label} value={label.toLowerCase()}>
                      {label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button className="icon-button" aria-label="Dismiss agent error" onClick={() => setError("")}>
              <X size={14} />
            </button>
          </div>
        )}
        <NativeChatMessageList
          thread={currentThread}
          readOnly={readOnly}
          approvals={approvals}
          turns={turns}
          checkpoints={checkpoints}
          historyActions={
            !readOnly && !!turns.length && ["fake", "codex", "claude"].includes(currentProvider?.kind || "")
          }
          onEditPrompt={(text) => {
            updatePrompt(text);
            promptInput.current?.focus();
          }}
          onHistory={changeHistory}
          running={running}
          loading={loading}
          agent={agentLabel(currentProvider?.kind, currentProvider?.name)}
          onOpenFile={(filePath) => {
            if (readOnly) return;
            if (onOpenFile) onOpenFile(filePath);
            else onReview(filePath, currentThread ? scopeFromThread(currentThread) : undefined);
          }}
          onRetry={(turnId) => {
            if (readOnly) return;
            const user = selectThreadSnapshot(useThreadsStore.getState(), id)?.items.find(
              (it) => it.turnId === turnId && it.kind === "user_message",
            );
            const payload = user?.payload as { text?: string; attachments?: Attachment[] } | undefined;
            if (payload?.text) void start(payload.text, false, payload.attachments || []);
          }}
        />
        {paused && !readOnly && (
          <div className="pause-strip">
            <button
              type="button"
              className="agent-active-link"
              disabled={busy}
              onClick={() => void continuePaused()}
            >
              Continue paused chat
              <ChevronRight size={13} />
            </button>
          </div>
        )}
        {active && active.id !== id && !readOnly && (
          <div className="pause-strip">
            <button className="agent-active-link" onClick={() => select(active)}>
              An agent is working in this repository. Open its session
              <ChevronRight size={13} />
            </button>
          </div>
        )}
        {!!currentThread?.workspaceId && (
          <Workers
            threadId={id}
            open={(worker) => {
              const ws = currentThread.workspaceId!;
              const layout = currentLayout(ws);
              if (!layout) return;
              const coordinatorTab = layout.tabs.find(
                (tab) => tab.entityId === id && tab.contentType === "agent-session",
              );
              const group = coordinatorTab?.groupId || layout.activeGroupId;
              const existing = layout.tabs.find(
                (tab) => tab.entityId === worker.threadId && tab.contentType === "agent-session",
              );
              if (existing && existing.groupId !== group) {
                apply(ws, {
                  type: "focus",
                  group: existing.groupId,
                  id: existing.id,
                });
                return;
              }
              const tab = existing || makeTab(ws, group, "agent-session", worker.threadId, worker.title);
              if (!existing) apply(ws, { type: "open", tab });
              apply(ws, {
                type: "split",
                group,
                direction: "horizontal",
                newGroup: crypto.randomUUID(),
                id: tab.id,
              });
            }}
          />
        )}
        {pendingApproval && !readOnly && (
          <NativeChatPromptCard
            key={pendingApproval.id}
            approval={pendingApproval}
            focused={focused && visible}
            respond={respondApproval}
          />
        )}
        {!readOnly && (
          <NativeChatComposer
            threadId={id}
            onConversationCommand={async (cmd, sidePrompt) => {
              if (cmd === "/handoff") {
                setHandoff(true);
                return;
              }
              if (cmd !== "/clear") {
                const last = turns.filter((t) => t.status !== "reverted").at(-1);
                if (last) await changeHistory(last.id, true, sidePrompt);
                return;
              }
              if (!checkout) return;
              try {
                const t = await api<Thread>("chat/create", {
                  workspaceId: checkout.id,
                  provider: providerID,
                  model: selectedModel,
                  settings: { mode: permissionMode },
                });
                const layout = currentLayout(checkout.id);
                if (layout)
                  apply(checkout.id, {
                    type: "open",
                    tab: makeTab(checkout.id, layout.activeGroupId, "agent-session", t.id, t.title),
                  });
              } catch (e) {
                setError(message(e));
              }
            }}
            inputRef={promptInput}
            value={prompt}
            onChange={updatePrompt}
            onSend={(text) => {
              if (!ready) {
                onSetup(currentProvider?.id);
                return;
              }
              void start(text);
            }}
            onStop={async () => {
              if (!id) return;
              try {
                await api("thread/interrupt", { id });
              } catch (e) {
                setError(message(e));
              }
            }}
            running={running}
            disabled={!repo || busy || loading || catalogPending || (!!active && active.id !== id)}
            hasMessages={hasMessages}
            providers={providers}
            providerId={providerID}
            model={controls.model}
            onSelectModel={(pid, m) => {
              selectProviderModel(pid, m);
            }}
            modelCatalog={modelCatalog}
            supportedEfforts={controls.efforts}
            tiers={controls.tiers}
            serviceTier={serviceTier}
            onChangeTier={(next) => {
              setDraft(repo, id, {
                ...draft,
                settings: { ...draft.settings, serviceTier: next },
              });
            }}
            effort={effectiveEffort}
            onChangeEffort={(next) => {
              setDraft(repo, id, {
                ...draft,
                settings: { ...draft.settings, effort: next },
              });
            }}
            usage={currentThread?.usage}
            onCompact={
              id && currentProvider?.capabilities?.compact
                ? async () => {
                    try {
                      await api("thread/compact", { id });
                    } catch (e) {
                      setError(message(e));
                    }
                  }
                : undefined
            }
            mode={permissionMode}
            onChangeMode={(next) => {
              const safe = normalizeMode(next, permissionProvider);
              setDraft(repo, id, {
                ...draft,
                settings: { ...draft.settings, mode: safe },
              });
            }}
            workspaceId={checkout?.id}
            repo={worktreePath || repo}
            onAttach={addAttachment}
            onAttachmentError={setError}
            attachments={attachments.map((a, index) => ({
              id: String(index),
              kind: a.kind === "review_comments" ? "comments" : (a.kind as AttachmentChip["kind"]),
              icon: a.kind === "review_comments" ? "message" : a.kind === "diff" ? "diff" : "file",
              label: a.path || a.label || a.kind,
            }))}
            onRemoveAttachment={(key) => {
              const index = Number(key);
              if (attachment && index === 0) removeAttachedDiff();
              else
                setDraft(repo, id, {
                  ...draft,
                  attachments: (draft.attachments || []).filter((_, i) => i !== index - (attachment ? 1 : 0)),
                });
            }}
            onAttachDiff={canAttachDiff ? attachCurrentDiff : undefined}
            onAttachComments={
              feedback.trim()
                ? () =>
                    addAttachment({
                      kind: "review_comments",
                      label: "Review comments",
                      content: feedback,
                    })
                : undefined
            }
            commentCount={commentCount}
            queued={queued}
            onQueue={(text, delivery) => {
              if (id) void start(text, true, undefined, false, delivery);
            }}
            onRemoveQueued={(qid) => {
              void api("queue/remove", { id: qid }).catch((e) => setError(message(e)));
            }}
            onOpenSettings={(id) => onSetup(id || currentProvider?.id)}
          />
        )}
      </div>
    </div>
  );
}
