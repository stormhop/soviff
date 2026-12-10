import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import "./pane.css";
import { NativeChatPromptCard, type PromptRespondArgs } from "../transcript/NativeChatPromptCard";
import {
  apply,
  currentLayout,
  makeTab,
} from "../../../entities/workspace-layout/model/tabs-store";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useShallow } from "zustand/react/shallow";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, X, MessageSquarePlus, SquareTerminal, SquareSplitVertical, Settings, WifiOff } from "lucide-react";
import type { ChatPaneActions } from "../../tab-group/WorkspaceTabs";
import { Hint } from "../../../shared/ui/Hint";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "../../../shared/ui/dropdown-menu";
import { isAntigravity } from "../../../entities/provider/model/types";
import { api } from "../../../shared/api/client";
import { useWorkerIndex } from "../../../shared/api/orchestration";
import {
  useAgentHealth,
  modelControls,
  useProviderModelsQuery,
  useProvidersQuery,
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
  ErrorPayload,
  Thread,
  ThreadSnapshot,
} from "../../../entities/session/model/types";
import {
  selectRepoThreads,
  useSessionDraft,
  useThreadsStore,
} from "../../../entities/session/model/threads-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import {
  useReviewStore,
  type ReviewContext,
  type ReviewScope,
} from "../../../entities/diff/model/review-store";
import {
  attachLocalFile,
  attachLocalPath,
  attachProjectPath,
} from "../composer/model/attachments";
import {
  appendInlineReference,
  formatNativeChatFileReference,
  formatNativeChatImageReference,
  mentionedFileTokens,
  removeImageReferenceToken,
} from "../composer/model/file-references";
import type { FollowupDelivery } from "../composer/model/types";
import { NativeChatComposer } from "../composer/NativeChatComposer";
import { NativeChatMessageList } from "../transcript/NativeChatMessageList";
import { agentLabel } from "../transcript/NativeChatEmptyState";
import { isAuthenticationFailure } from "../transcript/lib/agent-cycle";
import { HandoffDialog } from "./HandoffDialog";
import { NativeChatDropOverlay } from "./NativeChatDropOverlay";
import { useNativeChatFileDrop } from "./useNativeChatFileDrop";
import { NativeChatUsageLimitCard } from "./NativeChatUsageLimitCard";

const Workers = lazy(() => import("../composer/Workers").then((m) => ({ default: m.Workers })));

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
  const language = useLanguage();
  const id = useThreadsStore((s) => threadId ?? s.activeThreadId);
  const loading = useThreadsStore((s) =>
    threadId
      ? !s.itemIdsByThread[threadId] &&
        !s.loadErrorByThread[threadId] &&
        !s.agentErrorByThread[threadId]
      : s.activeThreadLoading,
  );
  const error = useThreadsStore((s) =>
    id ? s.agentErrorByThread[id] || s.agentError : s.agentError,
  );
  const loadError = useThreadsStore((s) =>
    id ? s.loadErrorByThread[id] || "" : "",
  );
  const sseStatus = useThreadsStore((s) => s.sseStatus);
  const {
    setActiveThreadId,
    setAgentError,
    setThreadError,
    loadThread,
    hydrateSnapshot,
    getDraft,
    setDraft,
    clearDraft,
  } = useThreadsStore.getState();
  const setError = useCallback(
    (msg: string) => {
      setThreadError(id, msg);
      if (!msg) setAgentError("");
    },
    [id, setThreadError, setAgentError],
  );
  const [showOfflineBanner, setShowOfflineBanner] = useState(false);
  useEffect(() => {
    if (sseStatus === "connected") {
      setShowOfflineBanner(false);
      return;
    }
    const timer = window.setTimeout(() => setShowOfflineBanner(true), 2000);
    return () => window.clearTimeout(timer);
  }, [sseStatus]);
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
  const promptSuggestion = useThreadsStore((s) => s.promptSuggestionByThread[id] || "");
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

  const draft = useSessionDraft(repo, id);
  const { prompt, attachment, route } = draft;
  const queued = useMemo(
    () =>
      (queue || []).map((q) => ({
        id: q.id,
        text: q.prompt,
        state: (q.state === "returned" ? "returned" : "waiting") as "waiting" | "returned",
        returnError: q.returnError,
        fromOrchestration: q.fromOrchestration,
        fromSender: q.fromSender,
      })),
    [queue],
  );
  const [handoff, setHandoff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const promptInput = useRef<HTMLElement>(null);
  const { data: allWorkers = [] } = useWorkerIndex();
  const workerSelf = useMemo(
    () => (id ? allWorkers.find((w) => w.threadId === id) : undefined),
    [allWorkers, id],
  );
  const coordinatorThread = useThreadsStore((s) =>
    workerSelf?.coordinator ? s.threadsById[workerSelf.coordinator] : undefined,
  );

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
  const providerID =
    currentThread?.provider || (!id || currentThread ? settings.provider : "");
  const configured = useProvidersQuery(true);
  const currentProvider = providers.find((p) => p.id === providerID) ??
    configured.data?.find(p => p.id === providerID && !p.ready && !settings.disabledAgents.includes(p.id));
  const draftModel = route?.provider === providerID ? route?.model : undefined;
  const profileModel = currentProvider?.model || "";
  const selectedModel =
    draftModel !== undefined
      ? draftModel || profileModel
      : (currentThread?.provider === providerID && currentThread.model) ||
        profileModel;
  const modelQuery = useProviderModelsQuery(
    currentProvider ?? null,
    Boolean(currentProvider),
    workspace || repo,
    currentProvider && isAntigravity(currentProvider) ? currentThread?.id : undefined,
  );
  const catalog = modelQuery.data;
  const loadingModels = Boolean(currentProvider?.ready && modelQuery.isFetching);
  const cli = currentProvider?.kind === "codex" || currentProvider?.kind === "claude";
  const cliHealth = useAgentHealth(cli ? currentProvider : undefined, cli);
  const signInRequired = catalog?.signInRequired || cliHealth.data?.signInRequired;
  const ready = currentProvider?.ready && !signInRequired;

  const turnSettings = { ...currentThread?.settings, ...draft.settings };
  const planMode = Boolean(turnSettings.plan);
  const permissionProvider =
    catalog?.claudeAuto &&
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
  const codex = currentProvider?.kind === "codex";
  const isAntigravityAgent = currentProvider && isAntigravity(currentProvider);
  const openProviderSetup = useCallback((action?: "sign-in" | "install") => {
    if (action === "sign-in" && isAntigravityAgent) {
      useRouterStore.getState().navigate({
        screen: "settings",
        settingsSection: "accounts",
        target: "antigravity",
      });
    } else {
      onSetup(currentProvider?.id);
    }
  }, [currentProvider?.id, isAntigravityAgent, onSetup]);
  const agentEffort = turnSettings.effort || currentProvider?.effort;
  const controls = modelControls(
    currentProvider,
    catalog,
    selectedModel,
    agentEffort || (codex && !catalog ? settings.effort : ""),
  );
  const catalogPending = codex && !catalog && loadingModels;
  const turnModel = (codex || isAntigravityAgent || currentProvider?.kind === "claude") && controls.model
    ? controls.model
    : draftModel;
  const keepThreadSettings =
    codex &&
    !catalog &&
    currentThread?.provider === providerID &&
    selectedModel === currentThread.model;
  const effectiveEffort = controls.effort ?? (!catalog && (keepThreadSettings || isAntigravityAgent) ? agentEffort : undefined);
  const requestedTier = turnSettings.serviceTier || controls.defaultTier;
  const serviceTier = controls.tiers.some((tier) => tier.id === requestedTier)
    ? requestedTier
    : "default";
  let sendTier: string | undefined;
  if (keepThreadSettings) sendTier = turnSettings.serviceTier;
  else if (currentProvider?.kind === "claude") {
    if (controls.tiers.length && turnSettings.serviceTier) sendTier = serviceTier;
  } else if (controls.tiers.length || (codex && turnSettings.serviceTier))
    sendTier = serviceTier;
  function updatePrompt(value: string) {
    const current = getDraft(repo, id);
    const previous = mentionedFileTokens(current.prompt);
    const next = mentionedFileTokens(value);
    const attachments = current.attachments?.filter((a) => {
      const ref = a.path || a.label;
      if (!ref || (a.kind !== "file" && a.kind !== "folder")) return true;
      const token = formatNativeChatFileReference(ref);
      return !previous.has(token) || next.has(token);
    });
    setDraft(repo, id, { ...current, prompt: value, attachments });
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
    const isDuplicate = (a: Attachment) =>
      a.kind === value.kind && a.path === value.path && a.label === value.label;
    const rest = (current.attachments || []).filter((a) => !isDuplicate(a));
    const nextAttachments = [...rest, value];
    let prompt = current.prompt;
    if (value.kind === "file" || value.kind === "folder") {
      const token = formatNativeChatFileReference(value.path || value.label || "");
      if (mentionPrompt === current.prompt) {
        prompt = current.prompt.replace(/@[^\s@]*$/, () => `${token} `);
      } else if (!mentionedFileTokens(current.prompt).has(token)) {
        prompt = appendInlineReference(current.prompt, token);
      }
    } else if (value.kind === "image") {
      const imageIndex = nextAttachments.filter((a) => a.kind === "image").length;
      const token = formatNativeChatImageReference(imageIndex);
      if (!current.prompt.includes(token)) {
        prompt = appendInlineReference(current.prompt, token);
      }
    }
    setDraft(repo, id, { ...current, prompt, attachments: nextAttachments });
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
      delivery?: FollowupDelivery,
    ) => {
      const effectiveAttachments = retryAttachments ?? attachments;
      const hasAttachment = effectiveAttachments.some(
        (a) =>
          a.kind === "image" ||
          ((a.kind === "file" || a.kind === "folder") && Boolean(a.path?.startsWith("/"))),
      );
      if (
        readOnly ||
        !repo ||
        (!text.trim() && !hasAttachment) ||
        busy ||
        loading ||
        catalogPending
      )
        return;
      if (!allowWhileRunning && running) return;
      if (!ready) {
        openProviderSetup(signInRequired ? "sign-in" : undefined);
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
        const resolvedDelivery = allowWhileRunning
          ? delivery || (settings.chatQueueFollowups ? "queue" : "steer")
          : undefined;
        const request = {
          repo,
          id: chatId,
          provider: providerID,
          model: turnModel,
          prompt: text.trim(),
          attachments: effectiveAttachments,
          delivery: resolvedDelivery,
          settings: {
            mode: permissionMode,
            effort: effectiveEffort,
            serviceTier: sendTier,
            plan: planMode || undefined,
          },
        };
        const next = await api<ThreadSnapshot>("thread/send", request).catch(async (e: unknown) => {
          if (!(e instanceof Error && "code" in e && e.code === "agent_folder_trust_required" && checkout)) {
            throw e;
          }
          const confirmed = await confirmAction({
            title: msg("Trust this folder?"),
            description: msg("Allow agents to load settings and hooks in this folder.\n{{v0}}", { v0: checkout.path }),
            confirmLabel: msg("Trust folder"),
          });
          if (!confirmed) return null;
          await api("workspace/agent-trust", { workspaceId: checkout.id, path: checkout.path });
          return api<ThreadSnapshot>("thread/send", request);
        });
        if (!next) return;
        hydrateSnapshot(next);
        if (!retryAttachments) clearDraft(repo, id);
        if (!allowWhileRunning) {
          setActiveThreadId(next.thread.id, true, repo);
          if (!threadId) {
            useRouterStore
              .getState()
              .navigate(
                { screen: "workspaces", threadId: next.thread.id },
                { replace: true },
              );
          }
        }
      } catch (e) {
        setError(message(e));
      } finally {
        setBusy(false);
      }
    },
    [
      language,
      repo,
      readOnly,
      prompt,
      busy,
      loading,
      running,
      ready,
      signInRequired,
      openProviderSetup,
      attachments,
      turnSettings.mode,
      effectiveEffort,
      sendTier,
      planMode,
      id,
      threadId,
      providerID,
      turnModel,
      catalogPending,
      checkout,
      permissionMode,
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

  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const pendingApproval = pendingApprovals[0] ?? null;
  const [approvalsCollapsed, setApprovalsCollapsed] = useState(false);

  useEffect(() => {
    setApprovalsCollapsed(false);
  }, [pendingApproval?.id]);

  useEffect(() => {
    if (!running) setStopping(false);
  }, [running, id]);

  const handleStop = useCallback(async () => {
    if (!id || stopping) return;
    setStopping(true);
    try {
      await api("thread/interrupt", { id });
    } catch (e) {
      setStopping(false);
      setError(message(e));
    }
  }, [id, stopping, setError]);

  useEffect(() => {
    if (!focused || !visible || readOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (
        document.querySelector(
          '[role="dialog"], [role="menu"], [role="listbox"], [data-native-chat-find="true"], [data-native-chat-subagent-panel], [data-worker-dock-panel="true"], [data-queue-editing="true"]',
        )
      ) {
        return;
      }
      if (pendingApprovals.length > 0 && !approvalsCollapsed) {
        e.preventDefault();
        setApprovalsCollapsed(true);
        return;
      }
      if (running && !stopping && id) {
        e.preventDefault();
        void handleStop();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focused, visible, readOnly, pendingApprovals.length, approvalsCollapsed, running, stopping, id, handleStop]);

  const latestErrorPayload = useThreadsStore((s) => {
    if (!id) return null;
    const itemIds = s.itemIdsByThread[id] || [];
    for (let i = itemIds.length - 1; i >= 0; i--) {
      const it = s.itemsById[itemIds[i]];
      if (it?.kind === "error") return (it.payload as ErrorPayload) || null;
      if (it?.kind === "assistant_message" || it?.kind === "user_message") break;
    }
    return null;
  });
  const { refetch: refetchModels } = modelQuery;
  useEffect(() => {
    if (visible && !running && isAntigravityAgent && latestErrorPayload &&
        isAuthenticationFailure(latestErrorPayload)) {
      void refetchModels();
    }
  }, [visible, running, isAntigravityAgent, latestErrorPayload, refetchModels]);

  const showPromptExpanded = Boolean(pendingApproval && !readOnly && !approvalsCollapsed);
  const showUsageLimitCard = Boolean(
    !readOnly &&
      !running &&
      currentThread &&
      (currentThread.usageLimitResetAt ||
        currentThread.usageLimitWindow ||
        latestErrorPayload?.code === "usage_limit"),
  );


  const respondApproval = useCallback(
    async (response: PromptRespondArgs) => {
      if (readOnly) return;
      try {
        await api("approval/respond", response);
        if (response.decision === "always")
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

  const composerDisabled = !repo || !providerID || busy || loading || catalogPending;
  const inlineImages = Boolean(currentProvider?.capabilities?.images);
  const effectiveRepo = worktreePath || repo;
  const { dropTargetRef, dragActive, dropTargetProps } = useNativeChatFileDrop({
    disabled: readOnly || !visible || composerDisabled,
    onDropFiles: (files) => {
      files.forEach((file) => {
        void attachLocalFile(file, {
          inlineImages,
          onAttach: addAttachment,
          onError: setError,
        });
      });
      promptInput.current?.focus();
    },
    onDropProjectPath: (path) => {
      void attachProjectPath(path, {
        repo: effectiveRepo,
        workspaceId: checkout?.id,
        onAttach: addAttachment,
        onError: setError,
      });
      promptInput.current?.focus();
    },
    onDropLocalPaths: (paths) => {
      paths.forEach((path) => {
        void attachLocalPath(path, {
          inlineImages,
          onAttach: addAttachment,
          onError: setError,
        });
      });
      promptInput.current?.focus();
    },
  });

  return (
    <div className="relative flex h-full min-h-0 min-w-0 w-full" data-chat-thread={id} hidden={!visible}>
      {handoff && (
        <HandoffDialog
          agents={providers}
          source={currentProvider}
          session={currentThread?.title || ""}
          repo={repo}
          defaultAgent={settings.provider}
          onCancel={() => setHandoff(false)}
          onStart={async (choice) => {
            if (!checkout) return;
            const snap = await api<ThreadSnapshot>("thread/handoff", {
              id,
              provider: choice.provider,
              model: choice.model,
              settings: choice.effort ? { effort: choice.effort } : {},
              handoffContext: choice.context,
            });
            hydrateSnapshot(snap);
            const layout = currentLayout(checkout.id);
            if (layout)
              apply(checkout.id, {
                type: "open",
                tab: makeTab(checkout.id, layout.activeGroupId, "agent-session", snap.thread.id, snap.thread.title),
              });
            setHandoff(false);
          }}
        />
      )}
      <div
        ref={dropTargetRef}
        data-native-chat-root="true"
        data-native-chat-working={running}
        data-chat-width={settings.chatWidth}
        tabIndex={-1}
        className="native-chat-appearance relative flex h-full min-h-0 w-full flex-col bg-chat-canvas focus:outline-none [container-type:size]"
        {...dropTargetProps}
      >
        {paneActions && (
          <div className="chat-pane-actions" role="toolbar" aria-label={msg("Chat actions")}>
            {focused && !readOnly && providers.some((provider) => provider.id !== providerID) && (
              <Hint label={msg("Hand off to agent")}>
                <button
                  aria-label={msg("Hand off to agent")}
                  disabled={!id || !hasMessages || busy || running}
                  onClick={() => setHandoff(true)}
                >
                  <MessageSquarePlus />
                </button>
              </Hint>
            )}
            {["claude", "codex"].includes(currentProvider?.kind ?? "") && (
              <Hint label={msg("Continue in terminal")}>
                <button
                  aria-label={msg("Continue in terminal")}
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
            <Hint label={msg("Split right")}>
              <button
                aria-label={msg("Split right")}
                disabled={!paneActions.splitRight}
                onClick={paneActions.splitRight}
              >
                <SquareSplitVertical />
              </button>
            </Hint>
            <DropdownMenu>
              <Hint label={msg("Chat settings")}>
                <DropdownMenuTrigger asChild>
                  <button aria-label={msg("Chat settings")}>
                    <Settings />
                  </button>
                </DropdownMenuTrigger>
              </Hint>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{msg("Width")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={settings.chatWidth}
                  onValueChange={(value) => {
                    if (value === "comfortable" || value === "wide" || value === "full")
                      void updateSettings({ chatWidth: value }).catch((e) => setError(message(e)));
                  }}
                >
                  {(["Comfortable", "Wide", "Full"] as const).map((label) => (
                    <DropdownMenuRadioItem key={label} value={label.toLowerCase()}>
                      {msg(label)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        {workerSelf?.coordinator && currentThread?.workspaceId && (
          <div className="worker-breadcrumb">
            <button
              type="button"
              onClick={() => {
                const ws = currentThread.workspaceId!;
                const layout = currentLayout(ws);
                if (!layout) return;
                const existing = layout.tabs.find(
                  (tab) =>
                    tab.entityId === workerSelf.coordinator &&
                    tab.contentType === "agent-session",
                );
                if (existing) {
                  apply(ws, {
                    type: "focus",
                    group: existing.groupId,
                    id: existing.id,
                  });
                } else {
                  apply(ws, {
                    type: "open",
                    tab: makeTab(
                      ws,
                      layout.activeGroupId,
                      "agent-session",
                      workerSelf.coordinator,
                      coordinatorThread?.title || "Coordinator",
                    ),
                  });
                }
              }}
            >
              <ArrowLeft size={12} />
              <span>{coordinatorThread?.title || msg("Coordinator")}</span>
            </button>
            <span className="text-muted-foreground">/</span>
            <span className="truncate font-medium text-foreground">{workerSelf.title}</span>
          </div>
        )}
        {showOfflineBanner && (
          <div className="sse-offline-banner" role="status">
            <WifiOff size={13} />
            <span>
              {sseStatus === "reconnecting"
                ? msg("Reconnecting to local agent server…")
                : msg("Disconnected from local agent server.")}
            </span>
          </div>
        )}
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button className="icon-button" aria-label={msg("Dismiss agent error")} onClick={() => setError("")}>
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
          loadError={loadError}
          onRetryLoad={() => {
            if (id) void loadThread(id);
          }}
          onSetup={openProviderSetup}
          agent={agentLabel(currentProvider?.kind, currentProvider?.name)}
          onOpenFile={(filePath) => {
            if (readOnly) return;
            if (onOpenFile) onOpenFile(filePath);
            else onReview(filePath, currentThread ? scopeFromThread(currentThread) : undefined);
          }}
          stopping={stopping}
          onContinue={() => {
            if (!readOnly) void start("Continue where you left off.", false, []);
          }}
        />
        {paused && !readOnly && !showUsageLimitCard && (
          <div className="pause-strip">
            <button
              type="button"
              className="agent-active-link"
              disabled={busy}
              onClick={() => void continuePaused()}
            >{msg("Continue paused chat")}<ChevronRight size={13} />
            </button>
          </div>
        )}
        {!!currentThread?.workspaceId && (
          <Suspense fallback={null}>
          <Workers
            threadId={id}
            onError={setError}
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
              if (Object.keys(layout.groups).length < 6) {
                apply(ws, {
                  type: "split",
                  group,
                  direction: "horizontal",
                  newGroup: crypto.randomUUID(),
                  id: tab.id,
                });
              } else {
                apply(ws, { type: "focus", group: tab.groupId, id: tab.id });
              }
            }}
          />
          </Suspense>
        )}
        {pendingApproval && !readOnly && (
          <NativeChatPromptCard
            key={pendingApproval.id}
            approvals={pendingApprovals}
            focused={focused && visible}
            collapsed={approvalsCollapsed}
            onToggleCollapse={setApprovalsCollapsed}
            respond={respondApproval}
            onCancel={async (approvalId) => {
              await api("approval/cancel", { id: approvalId }).catch((e) => setError(message(e)));
            }}
          />
        )}
        {showUsageLimitCard && !showPromptExpanded && (
          <NativeChatUsageLimitCard
            key={id + ":" + (turns.at(-1)?.id ?? "")}
            threadId={id}
            providerKind={currentProvider?.kind || ""}
            agentName={agentLabel(currentProvider?.kind, currentProvider?.name)}
            resetAt={currentThread?.usageLimitResetAt || latestErrorPayload?.resetAt}
            autoAt={currentThread?.usageLimitAutoAt}
            windowKind={currentThread?.usageLimitWindow || latestErrorPayload?.window}
            account={currentThread?.usageLimitAccount || latestErrorPayload?.account}
            errorText={latestErrorPayload?.message}
            canHandoff={providers.some((p) => p.id !== providerID && p.ready)}
            onContinue={() => void continuePaused()}
            onHandoff={() => setHandoff(true)}
            onError={setError}
            joined
          />
        )}
        {!readOnly && (
          <NativeChatComposer
            threadId={id}
            needsSignIn={Boolean(currentProvider && !ready)}
            joinedTop={showUsageLimitCard}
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
            promptSuggestion={running ? "" : promptSuggestion}
            onChange={updatePrompt}
            onSend={(text) => void start(text)}
            onStop={() => void handleStop()}
            running={running}
            stopping={stopping}
            disabled={composerDisabled}
            hasMessages={hasMessages}
            hasHandoffTarget={providers.some((p) => p.id !== providerID && p.ready)}
            provider={currentProvider}
            model={controls.model}
            onSelectModel={(model) => {
              setDraft(repo, id, {
                ...getDraft(repo, id),
                route: { provider: providerID, model },
              });
            }}
            modelCatalog={catalog}
            loadingModels={loadingModels}
            supportedEfforts={controls.efforts}
            tiers={controls.tiers}
            serviceTier={serviceTier}
            onChangeTier={(next) => {
              const current = getDraft(repo, id);
              setDraft(repo, id, {
                ...current,
                settings: { ...current.settings, serviceTier: next },
              });
            }}
            effort={effectiveEffort}
            onChangeEffort={(next) => {
              const current = getDraft(repo, id);
              setDraft(repo, id, {
                ...current,
                settings: { ...current.settings, effort: next },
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
            planMode={planMode}
            onTogglePlanMode={(next) => {
              setDraft(repo, id, {
                ...draft,
                settings: { ...draft.settings, plan: next },
              });
            }}
            workspaceId={checkout?.id}
            repo={worktreePath || repo}
            onAttach={addAttachment}
            onAttachmentError={setError}
            attachments={attachments.map((a, index) => ({
              id: String(index),
              kind: a.kind === "review_comments" ? "comments" : (a.kind as AttachmentChip["kind"]),
              icon:
                a.kind === "review_comments"
                  ? "message"
                  : a.kind === "diff"
                    ? "diff"
                    : "file",
              label: a.path?.startsWith("/") ? a.label || a.path : a.path || a.label || a.kind,
              path: a.path,
              mimeType: a.mimeType,
              previewUrl:
                a.kind === "image" && a.content && a.mimeType
                  ? `data:${a.mimeType};base64,${a.content}`
                  : undefined,
            }))}
            onRemoveAttachment={(key) => {
              const index = Number(key);
              if (attachment && index === 0) removeAttachedDiff();
              else {
                const current = getDraft(repo, id);
                const draftIndex = index - (attachment ? 1 : 0);
                const draftAttachments = current.attachments || [];
                const removed = draftAttachments[draftIndex];
                let nextPrompt = current.prompt;
                if (removed?.kind === "image") {
                  const removedImageIndex =
                    draftAttachments
                      .slice(0, draftIndex)
                      .filter((a) => a.kind === "image").length + 1;
                  nextPrompt = removeImageReferenceToken(
                    current.prompt,
                    removedImageIndex,
                  );
                }
                setDraft(repo, id, {
                  ...current,
                  prompt: nextPrompt,
                  attachments: draftAttachments.filter((_, i) => i !== draftIndex),
                });
              }
            }}
            onAttachDiff={canAttachDiff ? attachCurrentDiff : undefined}
            onAttachComments={
              feedback.trim()
                ? () =>
                    addAttachment({
                      kind: "review_comments",
                      label: msg("Review comments"),
                      content: feedback,
                    })
                : undefined
            }
            commentCount={commentCount}
            queued={queued}
            queuePaused={currentThread?.queuePaused}
            queuePauseReason={currentThread?.queuePauseReason}
            onQueue={(text, delivery) => {
              if (id) void start(text, true, undefined, delivery);
            }}
            onRemoveQueued={(qid) => {
              void api("queue/remove", { id: qid }).catch((e) => setError(message(e)));
            }}
            onResumeQueue={
              id
                ? () => {
                    void api<ThreadSnapshot>("queue/resume", { threadId: id })
                      .then(hydrateSnapshot)
                      .catch((e) => setError(message(e)));
                  }
                : undefined
            }
            onClearQueue={
              id
                ? () => {
                    void api("queue/clear", { threadId: id }).catch((e) => setError(message(e)));
                  }
                : undefined
            }
            onSendAllQueued={
              id
                ? () => {
                    void api<ThreadSnapshot>("queue/send-all", { threadId: id })
                      .then(hydrateSnapshot)
                      .catch((e) => setError(message(e)));
                  }
                : undefined
            }
            onRetryQueued={
              id
                ? (qid) => {
                    void api<ThreadSnapshot>("queue/retry", { threadId: id, id: qid })
                      .then(hydrateSnapshot)
                      .catch((e) => setError(message(e)));
                  }
                : undefined
            }
            onOpenSettings={(targetId) => onSetup(targetId || currentProvider?.id)}
          />
        )}
        {dragActive && <NativeChatDropOverlay />}
      </div>
    </div>
  );
}
