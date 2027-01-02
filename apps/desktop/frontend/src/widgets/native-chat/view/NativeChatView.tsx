import { openProjectless, projectlessDraft } from "../../../entities/session/model/projectless";
import { createChat, isUntouchedChat } from "../../../entities/session/model/create-chat";
import { usingKeyboard } from "../../../shared/lib/last-input";
import { isAbsoluteFilePath } from "../../../shared/lib/local-path";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import "./pane.css";
import { ChatStart } from "../../../pages/welcome/ui/ChatStart";
import {
  NativeChatPromptCard,
  type PromptRespondArgs,
} from "../transcript/NativeChatPromptCard";
import {
  apply,
  currentLayout,
  loadLayout,
  makeChatTab,
} from "../../../entities/workspace-layout/model/tabs-store";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { wakeWorkspaces } from "../../../shared/api/workspaces";
import { useShallow } from "zustand/react/shallow";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Ellipsis,
  Moon,
  Terminal,
  X,
  WifiOff,
} from "lucide-react";
import { activeSpaceId } from "../../../entities/space/model/spaces";
import { taskError } from "../../../shared/api/work-tasks";
import { openTaskChat, startTask } from "../../../features/work-task/create-task";
import { resetHomeTask, useHomeTask } from "../../../features/work-task/home-mode";
import { HomeTaskForm } from "../../../features/work-task/HomeTaskForm";
import { canNameTask, emptyNames } from "../../../features/work-task/task-names";
import { TaskChatNotice } from "../../work-task/TaskChatNotice";
import type { ChatPaneActions } from "../../tab-group/WorkspaceTabs";
import { syncWorkspaceTab } from "../../tab-group/tab-navigation";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "../../../shared/ui/dropdown-menu";
import { isAntigravity } from "../../../entities/provider/model/types";
import { api } from "../../../shared/api/client";
import { copyText } from "../../../shared/lib/clipboard";
import { showRightPanel } from "../../../entities/workspace/model/workspace-actions";
import { useThreadWorker } from "../../../shared/api/orchestration";
import { shortTaskTitle } from "../composer/model/task-title";
import { invalidateRepoQueries,
  useAgentHealth,
  modelControls,
  useProviderModelsQuery,
  useProvidersQuery,
} from "../../../shared/api/query-client";
import { registerFocusHandler } from "../../../shared/commands";
import {
  routedThreadId,
  underlyingRoute,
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
  type ChatReply,
  retainChat,
  selectRepoThreads,
  useSessionDraft,
  useThreadsStore,
} from "../../../entities/session/model/threads-store";
import {
  needsDraftContent,
  restoreDraftAttachment,
  sendableAttachment,
  storeDraftAttachment,
} from "../../../entities/session/model/draft-storage";
import { useProjectSettings } from "../../../entities/space/model/spaces";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useTeamSelectionStore } from "../../../entities/session/model/team-selection-store";
import {
  useReviewStore,
  type ReviewScope,
} from "../../../entities/diff/model/review-store";
import {
  attachLocalFile,
  attachLocalPath,
  attachProjectPath,
  trackAttachment,
  uniqueAttachment,
  usePendingAttachments,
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
import { isAuthenticationFailure, rejectedModel } from "../transcript/lib/agent-cycle";
import { HandoffDialog } from "./HandoffDialog";
import { TeamPreparation } from "./TeamPreparation";
import { GoalStrip, type GoalAction } from "./GoalStrip";
import { NativeChatDropOverlay } from "./NativeChatDropOverlay";
import { useNativeChatFileDrop } from "./useNativeChatFileDrop";
import { NativeChatUsageLimitCard } from "./NativeChatUsageLimitCard";
import { requestProjectLocate } from "../../../features/project-location/ProjectFolderLocator";
import { latestActiveTurnId } from "./history";
import { parseReply, replyExcerpt, replyPrompt } from "../composer/model/reply";

const JiraChatBar = lazy(() =>
  import("../../../pages/tasks/jira/JiraChatBar").then((module) => ({ default: module.JiraChatBar })),
);
const Workers = lazy(() =>
  import("../composer/Workers").then((m) => ({ default: m.Workers })),
);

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

function useChatAction<Args extends unknown[], Result>(handler: (...args: Args) => Result) {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  }, [handler]);
  return useCallback((...args: Args) => latest.current(...args), []);
}

let startingUp = true;

export function NativeChatView({
  repo,
  threadId,
  homeWorkspaceId,
  projectless = false,
  focused = true,
  paneActions,
  visible: shown,
  parked = false,
  onReview,
  providers,
  onSetup,
  onOpenFile,
}: {
  repo: string;
  visible: boolean;
  parked?: boolean;
  threadId?: string;
  homeWorkspaceId?: string;
  projectless?: boolean;
  focused?: boolean;
  paneActions?: ChatPaneActions;
  onReview: (path?: string, scope?: ReviewScope) => void;
  providers: Provider[];
  onSetup: (id?: string) => void;
  onOpenFile?: (path: string) => void;
}) {
  const visible = shown && !parked;
  const language = useLanguage();
  const id = useThreadsStore((s) =>
    homeWorkspaceId ? "" : (threadId ?? (projectless ? "" : s.activeThreadId)),
  );
  const draftId = homeWorkspaceId ? `home-${homeWorkspaceId}` : projectless && !id ? projectlessDraft : id;
  const untouched = useThreadsStore((s) => isUntouchedChat(s.threadsById[id]));
  const historyLoading = useThreadsStore((s) =>
    threadId
      ? s.historyBefore[threadId] === undefined &&
        !s.loadErrorByThread[threadId] &&
        !s.agentErrorByThread[threadId]
      : !homeWorkspaceId && !projectless && s.activeThreadLoading,
  );
  const loading = historyLoading && !untouched;
  const error = useThreadsStore((s) =>
    homeWorkspaceId || projectless
      ? s.agentErrorByThread[draftId]
      : s.agentErrorByThread[id] || s.agentError,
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
      setThreadError(draftId, msg);
      if (!msg) setAgentError("");
    },
    [draftId, setThreadError, setAgentError],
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
  const pendingTeamId = useTeamSelectionStore((s) => s.pendingTeamId);
  const setPendingTeamId = useTeamSelectionStore((s) => s.setPendingTeamId);
  const draft = useSessionDraft(repo, draftId);
  useEffect(() => {
    if (!pendingTeamId || !homeWorkspaceId) return;
    const teamSnapshot = settings.teams.find(
      (team) => team.id === pendingTeamId,
    );
    if (!teamSnapshot) return;
    setDraft(repo, draftId, { ...getDraft(repo, draftId), teamSnapshot });
    setPendingTeamId("");
  }, [
    pendingTeamId,
    homeWorkspaceId,
    settings.teams,
    repo,
    draftId,
    getDraft,
    setDraft,
    setPendingTeamId,
  ]);
  const background = useRouterStore(underlyingRoute);
  const settingsOpen = useRouterStore((s) => s.route.screen === "settings");
  const routeThreadId = routedThreadId(background);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const setAgentScope = useReviewStore((s) => s.setAgentScope);

  const fallbackThreadId = useThreadsStore((s) =>
    projectless || threadId || homeWorkspaceId || id || !repoLoaded || userSelected
      ? undefined
      : selectRepoThreads(s, repo)[0]?.id,
  );
  const currentThread = useThreadsStore(useShallow((s) => {
    const thread = s.threadsById[id];
    if (!thread) return null;
    const { updatedAt, ...chat } = thread;
    return chat;
  }));
  const transcriptThread = useThreadsStore(useShallow((s) => {
    const thread = s.threadsById[id];
    if (!thread) return null;
    const { id: threadId, workspaceId, workspacePath, worktree, repo, model, teamRole } = thread;
    return { id: threadId, workspaceId, workspacePath, worktree, repo, model, teamRole };
  }));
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
  const homeTask = useHomeTask((s) => !!homeWorkspaceId && s.mode === "task");
  const promptSuggestion = useThreadsStore(
    (s) => s.promptSuggestionByThread[id] || "",
  );
  const hydrated = useThreadsStore((s) => s.historyBefore[id] !== undefined);
  const hasMessages = useThreadsStore((s) =>
    Boolean(s.itemIdsByThread[id]?.length),
  );
  const canChooseTeam = !projectless && !homeTask && Boolean(
    homeWorkspaceId ||
    (currentThread &&
      currentThread.status === "idle" &&
      !hasMessages &&
      !currentThread.team),
  );
  const displayTeam =
    currentThread?.team || (canChooseTeam ? draft.teamSnapshot : undefined);
  const activeTeam =
    currentThread?.teamRole && currentThread.teamRole !== "coordinator"
      ? undefined
      : displayTeam;
  const assignedRole =
    currentThread?.teamRole === "implementation" || currentThread?.teamRole === "research"
      ? displayTeam?.implementation
      : currentThread?.teamRole === "review"
        ? displayTeam?.review
        : activeTeam?.coordinator;
  const selectedTemplate =
    displayTeam && settings.teams.find((team) => team.id === displayTeam.id);
  const teamTemplateDeleted = Boolean(displayTeam && !selectedTemplate);
  const teamTemplateStale = Boolean(
    displayTeam && selectedTemplate?.version !== displayTeam.version,
  );
  const unreadSeq = useThreadsStore((s) =>
    s.heldUnreadId !== id && s.threadsById[id]?.unread ? s.seqByThread[id] : 0,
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
  const routeWorkspace =
    background.screen === "workspaces" ? background.workspaceId : undefined;
  const checkout = useWorkspacesStore(
    (s) =>
      s.byId[
        homeWorkspaceId || currentThread?.workspaceId || routeWorkspace || ""
      ],
  );
  const chatDefaults = useProjectSettings(checkout?.projectId);
  const unavailableProjectId = useProjectsStore((s) =>
    checkout && s.byId[checkout.projectId]?.pathUnavailable
      ? checkout.projectId
      : "",
  );
  const pathUnavailable = Boolean(
    unavailableProjectId || checkout?.pathUnavailable,
  );
  const readOnly = Boolean(currentThread?.outcome || checkout?.isSleeping);
  const worktreePath =
    checkout?.kind === "worktree"
      ? checkout.path
      : currentThread?.worktree || undefined;
  const worktreeBranch = checkout?.branch || currentThread?.branch || undefined;
  const baseCommit =
    checkout?.baseRef || currentThread?.baseCommit || undefined;

  const attachmentKey = JSON.stringify([repo, draftId]);
  const restoring = draft.attachments?.some(needsDraftContent) ?? false;
  const unavailable = draft.attachments?.find((item) => item.unavailable);
  const attaching = usePendingAttachments(attachmentKey);
  const { prompt, attachment, route, reply } = draft;
  const queued = useMemo(
    () =>
      (queue || []).map((q) => ({
        id: q.id,
        text: q.prompt,
        state: (q.state === "returned" ? "returned" : "waiting") as
          "waiting" | "returned",
        returnError: q.returnError,
        fromOrchestration: q.fromOrchestration,
        fromSender: q.fromSender,
      })),
    [queue],
  );
  const [handoff, setHandoff] = useState(false);
  const [localBusy, setBusy] = useState(false);
  const teamStart = useTeamSelectionStore((s) => s.starts[attachmentKey]);
  const preparingTeam = Boolean(teamStart && !teamStart.error);
  const busy = localBusy || preparingTeam;
  const preparation =
    teamStart &&
    !currentThread?.team &&
    (preparingTeam ||
      (teamStart.teamId === displayTeam?.id &&
        teamStart.version === displayTeam.version &&
        teamStart.prompt === prompt.trim()))
      ? teamStart
      : undefined;
  const [followLatestKey, setFollowLatestKey] = useState("");
  const [stopping, setStopping] = useState(false);
  const promptInput = useRef<HTMLElement>(null);
  const revealMessage = useRef<(id: string) => void>(null);
  const replyAvailable = useThreadsStore((state) => {
    const source = reply?.id && state.itemsById[reply.id];
    return !!source && state.turnsById[source.turnId]?.status !== "reverted";
  });
  const workerSelf = useThreadWorker(id);
  const [continueDispatch, setContinueDispatch] = useState("");
  const coordinatorThread = useThreadsStore(useShallow((s) => {
    const thread = workerSelf?.coordinator && s.threadsById[workerSelf.coordinator];
    return thread ? { title: thread.title, workspaceId: thread.workspaceId } : undefined;
  }));

  useEffect(() => {
    if (!focused) return;
    return registerFocusHandler("composer", () => promptInput.current?.focus());
  }, [focused]);

  useEffect(() => {
    if (!focused) return;
    setAgentScope({ repo, worktreePath, worktreeBranch, baseCommit });
  }, [focused, repo, worktreePath, worktreeBranch, baseCommit, setAgentScope]);

  useEffect(() => {
    if (threadId || homeWorkspaceId || !repo) return;
    if (!repoLoaded) return;
    if (routeThreadId || routeWorkspace) return;
    const activeBelongsToRepo = Boolean(id && currentThread?.repo === repo);
    if (activeBelongsToRepo) return;
    if (id && currentThread && currentThread.repo !== repo) {
      setActiveThreadId("");
      return;
    }
    if (fallbackThreadId) {
      const existingDraft = getDraft(repo, "");
      if (!existingDraft.prompt.trim()) {
        setActiveThreadId(fallbackThreadId);
      }
    }
  }, [
    repo,
    id,
    fallbackThreadId,
    threadId,
    homeWorkspaceId,
    repoLoaded,
    currentThread,
    routeThreadId,
    routeWorkspace,
    setActiveThreadId,
    getDraft,
  ]);

  useEffect(() => {
    if (!id) return;
    const release = retainChat(id);
    const state = useThreadsStore.getState();
    const thread = state.threadsById[id];
    if (
      thread?.teamRole === "coordinator" &&
      (thread.status === "running" || thread.status === "starting") &&
      state.turnIdsByThread[id]?.length === 1 &&
      state.historyBefore[id] !== undefined
    ) {
      void state.catchUpThread(id);
    }
    return release;
  }, [id]);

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
  const clarification = workerSelf?.canClarify && workerSelf.id === continueDispatch && !running && !readOnly;
  const isolated = Boolean(worktreePath);
  const workspace =
    checkout?.path ||
    currentThread?.workspacePath ||
    currentThread?.worktree ||
    (id || !isolated ? repo : "");
  const providerID =
    assignedRole?.provider ||
    currentThread?.provider ||
    (projectless && !id && (providers.find((p) => p.id === draft.route?.provider)?.id ||
      providers.find((p) => p.id === chatDefaults.provider)?.id || providers[0]?.id)) ||
    (!id || currentThread ? chatDefaults.provider : "");
  const configured = useProvidersQuery(true);
  const currentProvider =
    providers.find((p) => p.id === providerID) ??
    configured.data?.find(
      (p) =>
        p.id === providerID &&
        !p.ready &&
        !settings.disabledAgents.includes(p.id),
    );
  const draftModel = route?.provider === providerID ? route?.model : undefined;
  const profileModel = currentProvider?.model || "";
  const selectedModel =
    assignedRole?.model ||
    (draftModel !== undefined
      ? draftModel || profileModel
      : (currentThread?.provider === providerID && currentThread.model) ||
        profileModel);
  const modelQuery = useProviderModelsQuery(
    currentProvider ?? null,
    Boolean(currentProvider) && !settingsOpen,
    workspace || repo,
    currentProvider && isAntigravity(currentProvider)
      ? currentThread?.id
      : undefined,
  );
  const latestError = useThreadsStore((s) => {
    if (!id) return null;
    const itemIds = s.itemIdsByThread[id] || [];
    for (let i = itemIds.length - 1; i >= 0; i--) {
      const it = s.itemsById[itemIds[i]];
      if (it?.kind === "error") return it;
      if (it?.kind === "assistant_message" || it?.kind === "user_message")
        break;
    }
    return null;
  });
  const latestErrorPayload = latestError?.payload as ErrorPayload | undefined;
  const [recheckedError, setRecheckedError] = useState<string>();
  const codex = currentProvider?.kind === "codex";
  const refused = codex && !assignedRole && latestError && latestError.id !== recheckedError
    ? rejectedModel(latestErrorPayload, currentThread?.model)
    : undefined;
  const loadingModels = Boolean(
    currentProvider?.ready && modelQuery.isFetching,
  );
  const cli =
    currentProvider?.kind === "codex" || currentProvider?.kind === "claude";
  const cliHealth = useAgentHealth(
    cli ? currentProvider : undefined,
    cli && !settingsOpen,
  );
  const signInRequired =
    modelQuery.data?.signInRequired || cliHealth.data?.signInRequired;
  const catalog = useMemo(() => {
    const data = modelQuery.data;
    if (!codex || !data) return data;
    const cachedModels = data.cachedModels || modelQuery.isError;
    return {
      ...data,
      signInRequired,
      cachedModels,
      models: refused ? data.models.filter((id) => id !== refused) : data.models,
      defaultModel: cachedModels || signInRequired || data.defaultModel === refused ? undefined : data.defaultModel,
    };
  }, [codex, modelQuery.data, modelQuery.isError, signInRequired, refused]);
  const ready = currentProvider?.ready && !signInRequired;

  const turnSettings = { ...currentThread?.settings, ...draft.settings };
  const planMode = Boolean(turnSettings.plan);
  const permissionProvider =
    catalog?.claudeAuto && currentProvider?.capabilities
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
      chatDefaults.agentPermissionOverrides[providerID] ||
      chatDefaults.agentPermissionDefault,
    permissionProvider,
  );
  const isAntigravityAgent = currentProvider && isAntigravity(currentProvider);
  const openProviderSetup = useCallback(
    (action?: "sign-in" | "install") => {
      if (action === "sign-in" && isAntigravityAgent) {
        useRouterStore.getState().navigate({
          screen: "settings",
          settingsSection: "accounts",
          target: "antigravity",
        });
      } else {
        onSetup(currentProvider?.id);
      }
    },
    [currentProvider?.id, isAntigravityAgent, onSetup],
  );
  const agentEffort = turnSettings.effort || currentProvider?.effort;
  const controls = modelControls(
    currentProvider,
    catalog,
    selectedModel,
    assignedRole?.effort ||
      agentEffort ||
      (codex && !catalog ? "medium" : ""),
  );
  const catalogPending = codex && !assignedRole && !catalog && loadingModels;
  const needsModel = Boolean(codex && !assignedRole && ready && !catalogPending &&
    (catalog?.cachedModels || !catalog?.models.includes(controls.model)));
  const turnModel =
    assignedRole?.model ??
    ((codex || isAntigravityAgent || currentProvider?.kind === "claude") &&
    controls.model
      ? controls.model
      : draftModel);
  const keepThreadSettings =
    codex &&
    !catalog &&
    currentThread?.provider === providerID &&
    selectedModel === currentThread.model;
  const effectiveEffort =
    assignedRole?.effort ??
    controls.effort ??
    (!catalog && (keepThreadSettings || isAntigravityAgent)
      ? agentEffort
      : undefined);
  const requestedTier = turnSettings.serviceTier || controls.defaultTier;
  const serviceTier = controls.tiers.some((tier) => tier.id === requestedTier)
    ? requestedTier
    : "default";
  let sendTier: string | undefined;
  if (keepThreadSettings) sendTier = turnSettings.serviceTier;
  else if (currentProvider?.kind === "claude") {
    if (controls.tiers.length && turnSettings.serviceTier)
      sendTier = serviceTier;
  } else if (controls.tiers.length || (codex && turnSettings.serviceTier))
    sendTier = serviceTier;
  function updatePrompt(value: string) {
    const current = getDraft(repo, draftId);
    const previous = mentionedFileTokens(current.prompt);
    const next = mentionedFileTokens(value);
    const attachments = current.attachments?.filter((a) => {
      const ref = a.path || a.label;
      if (!ref || (a.kind !== "file" && a.kind !== "folder")) return true;
      const token = formatNativeChatFileReference(ref);
      return !previous.has(token) || next.has(token);
    });
    setDraft(repo, draftId, { ...current, prompt: value, attachments });
  }

  function setReply(next?: ChatReply) {
    const current = getDraft(repo, draftId);
    const reply = next && {
      ...next,
      text: replyExcerpt(next.text),
      agentLabel:
        next.author === "agent"
          ? next.agentLabel || currentProvider?.name
          : undefined,
    };
    setDraft(repo, draftId, { ...current, reply });
  }

  async function replaceDraftFromHistory(
    targetThreadId: string,
    text: string,
    sourceAttachments: Attachment[] = [],
  ) {
    const stored = await Promise.all(
      sourceAttachments.map(async (item) => {
        if (item.kind === "image" && !item.content)
          return { ...item, unavailable: true };
        if (
          (item.kind === "file" || item.kind === "folder") &&
          !item.content &&
          item.path
        ) {
          try {
            const file = isAbsoluteFilePath(item.path)
              ? await api<Attachment>("chat/attachment/path", {
                  path: item.path,
                  inlineImages: false,
                })
              : await api<Attachment>("project/attachment", {
                  path: item.path,
                  repo,
                  workspaceId: currentThread?.workspaceId,
                });
            if (file.kind !== item.kind) return { ...item, unavailable: true };
          } catch {
            return { ...item, unavailable: true };
          }
        }
        return storeDraftAttachment(item);
      }),
    );
    const previous = getDraft(repo, targetThreadId);
    const displaced = await Promise.all(
      (previous.attachments || []).map(restoreDraftAttachment),
    );
    const { reply, body } = parseReply(text);
    setDraft(repo, targetThreadId, {
      ...previous,
      reply,
      prompt: body,
      attachment: null,
      attachments: stored,
    });
    if (
      previous.prompt ||
      previous.reply ||
      previous.attachment ||
      previous.attachments?.length
    ) {
      useWorkspaceStore.getState().addUndoToast({
        id: `restore-chat-draft-${targetThreadId}`,
        text: msg("Draft replaced with message history"),
        actionLabel: msg("Restore previous draft"),
        onAction: () => {
          void Promise.all(displaced.map((item) => storeDraftAttachment(item)))
            .then((attachments) =>
              setDraft(repo, targetThreadId, { ...previous, attachments }),
            )
            .catch((e) => setError(message(e)));
        },
      });
    }
  }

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
      ...(draft.attachments || []).map(sendableAttachment),
    ],
    [attachment, draft.attachments],
  );

  async function addAttachment(input: Attachment, mentionPrompt?: string) {
    const stored = await storeDraftAttachment(input);
    const current = getDraft(repo, draftId);
    const value = uniqueAttachment(stored, current.attachments ?? []);
    const isDuplicate = (a: Attachment) =>
      a.kind === value.kind && a.path === value.path && a.label === value.label;
    const rest = (current.attachments || []).filter((a) => !isDuplicate(a));
    const nextAttachments = [...rest, value];
    let prompt = current.prompt;
    if (value.kind === "file" || value.kind === "folder") {
      const token = formatNativeChatFileReference(
        value.path || value.label || "",
      );
      if (mentionPrompt === current.prompt) {
        prompt = current.prompt.replace(/@[^\s@]*$/, () => `${token} `);
      } else if (!mentionedFileTokens(current.prompt).has(token)) {
        prompt = appendInlineReference(current.prompt, token);
      }
    } else if (value.kind === "image") {
      const imageIndex = nextAttachments.filter(
        (a) => a.kind === "image",
      ).length;
      const token = formatNativeChatImageReference(imageIndex);
      if (!current.prompt.includes(token)) {
        prompt = appendInlineReference(current.prompt, token);
      }
    }
    setDraft(repo, draftId, {
      ...current,
      prompt,
      attachments: nextAttachments,
    });
  }

  async function changeGoal(action: GoalAction) {
    if (!id || !currentThread?.goal) {
      setError(msg("This chat has no goal"));
      return;
    }
    if (action === "edit") {
      updatePrompt("/goal " + currentThread.goal.objective);
      promptInput.current?.focus();
      return;
    }
    if (action === "resume") {
      await start("/goal resume", false, []);
      return;
    }
    if (action === "pause") {
      await handleStop();
      return;
    }
    try {
      await api("thread/goal", { id, action });
    } catch (e) {
      setError(message(e));
    }
  }

  async function runViewCommand(cmd: string, value = "") {
    if (cmd === "/diff") {
      showRightPanel("Source Control");
      return;
    }
    if (cmd === "/usage") {
      useRouterStore.getState().navigate({ screen: "settings", settingsSection: "stats" });
      return;
    }
    if (!id) return;
    try {
      if (cmd === "/rename") {
        const updated = await api<Thread>("thread/rename", { id, title: value });
        useThreadsStore.setState((s) => ({ threadsById: { ...s.threadsById, [updated.id]: updated } }));
        return;
      }
      const state = useThreadsStore.getState();
      const answer = (state.itemIdsByThread[id] || [])
        .map((itemId) => state.itemsById[itemId])
        .filter((item) => item?.kind === "assistant_message" && !item.preview)
        .at(-1);
      const text = (answer?.payload as { text?: string } | undefined)?.text?.trim();
      if (!text) {
        setError(msg("This chat has no answer to copy"));
        return;
      }
      await copyText(text);
      useWorkspaceStore.getState().setToast(msg("Answer copied"));
    } catch (e) {
      setError(message(e));
    }
  }

  function openRelatedChat(
    thread: Pick<Thread, "id" | "title" | "workspaceId">,
  ) {
    if (projectless) return openProjectless(thread.id);
    if (homeWorkspaceId) {
      useRouterStore
        .getState()
        .navigate({
          screen: "workspaces",
          workspaceId: homeWorkspaceId,
          tabId: "chat:" + thread.id,
        });
      return;
    }
    const host = routeWorkspace || currentThread?.workspaceId;
    if (!host) return;
    if (thread.workspaceId && thread.workspaceId !== host) {
      useRouterStore
        .getState()
        .navigate({
          screen: "workspaces",
          workspaceId: thread.workspaceId,
          tabId: "chat:" + thread.id,
        });
      return;
    }
    const layout = currentLayout(host);
    if (!layout) return;
    const existing = layout.tabs.find(
      (tab) =>
        tab.entityId === thread.id && tab.contentType === "agent-session",
    );
    if (existing)
      apply(host, { type: "focus", group: existing.groupId, id: existing.id });
    else
      apply(host, {
        type: "open",
        tab: makeChatTab(host, layout.activeGroupId, thread),
      });
    syncWorkspaceTab(host);
  }

  async function startNewChatWithTeam() {
    const snapshot = activeTeam || currentThread?.team;
    if (!snapshot) return;
    let team =
      settings.teams.find((item) => item.id === snapshot.id) || snapshot;
    if (!(settings.teams || []).some((item) => item.id === team.id)) {
      const base = `${team.name.slice(0, 60)} ${msg("copy")}`;
      let name = base;
      let suffix = 2;
      while (
        settings.teams.some(
          (item) => item.name.toLowerCase() === name.toLowerCase(),
        )
      )
        name = `${base} ${suffix++}`;
      team = { ...team, id: crypto.randomUUID(), version: 0, name };
      const saved = await updateSettings({
        teams: [...(settings.teams || []), team],
        defaultTeamId: settings.defaultTeamId,
        teamsVersion: settings.teamsVersion,
      });
      if (!saved) {
        setError(msg("Could not save teams. Your changes are still here."));
        return;
      }
      team =
        useSettingsStore
          .getState()
          .settings.teams.find((item) => item.id === team.id) || team;
    }
    const workspaceId =
      currentThread?.workspaceId || homeWorkspaceId || checkout?.id;
    if (!workspaceId) return;
    try {
      const thread = await createChat({
        workspaceId,
        provider: team.coordinator.provider,
        model: team.coordinator.model,
        title: "New chat",
        settings: { mode: permissionMode },
      });
      setDraft(repo, thread.id, {
        ...getDraft(repo, thread.id),
        teamSnapshot: team,
      });
      openRelatedChat(thread);
    } catch (e) {
      setError(message(e));
    }
  }

  async function openTeamCoordinator() {
    const parentId = currentThread?.teamParentId;
    if (!parentId) return;
    const parent =
      useThreadsStore.getState().threadsById[parentId] ||
      (await loadThread(parentId))?.thread;
    if (!parent) {
      setError(msg("The coordinator chat is no longer available."));
      return;
    }
    openRelatedChat(parent);
  }

  async function changeHistory(
    turnId: string,
    fork: boolean,
    text?: string,
    messageAttachments?: Attachment[],
  ) {
    if (!currentThread || (!projectless && !currentThread.workspaceId) || !turns.length) return;
    const latestTurnId = latestActiveTurnId(turns);
    if (!latestTurnId) return;
    try {
      const result = await api<ThreadSnapshot>(
        fork ? "thread/fork" : "thread/rewind",
        { id, turnId, latestTurnId },
      );
      hydrateSnapshot(result);
      if (fork) {
        if (text?.trim())
          await replaceDraftFromHistory(
            result.thread.id,
            text.trim(),
            messageAttachments,
          );
        if (projectless) return openProjectless(result.thread.id);
        const ws = routeWorkspace || currentThread.workspaceId!;
        const layout = currentLayout(ws);
        if (!layout) return;
        const group = layout.activeGroupId;
        const tab = makeChatTab(ws, group, result.thread);
        apply(ws, { type: "open", tab });
        apply(ws, {
          type: "split",
          group,
          direction: "horizontal",
          newGroup: crypto.randomUUID(),
          id: tab.id,
        });
        syncWorkspaceTab(ws);
      } else {
        await replaceDraftFromHistory(id, text || "", messageAttachments);
        promptInput.current?.focus();
      }
    } catch (e) {
      setError(message(e));
    }
  }

  async function undoTurnChanges(turnId: string) {
    const latestTurnId = latestActiveTurnId(turns);
    if (!currentThread || !latestTurnId) return;
    const later = turnId !== latestTurnId;
    const confirmed = await confirmAction({
      title: msg("Undo this turn?"),
      description: later
        ? msg("Files return to their state before this turn. This turn and all later ones are removed from the chat, and your message goes back to the message field.")
        : msg("Files return to their state before this turn. The turn is removed from the chat, and your message goes back to the message field."),
      confirmLabel: msg("Undo turn"),
      destructive: true,
    });
    if (!confirmed) return;
    const { itemIdsByThread, itemsById } = useThreadsStore.getState();
    const request = (itemIdsByThread[id] ?? [])
      .map((itemId) => itemsById[itemId])
      .find((item) => item?.turnId === turnId && item.kind === "user_message")
      ?.payload as { text?: string; attachments?: Attachment[] } | undefined;
    try {
      await api("turn/undo", { threadId: id, turnId, latestTurnId });
      await replaceDraftFromHistory(id, request?.text || "", request?.attachments);
      promptInput.current?.focus();
    } catch (e) {
      setError(message(e));
    } finally {
      void loadThread(id);
      void invalidateRepoQueries(currentThread.workspacePath || currentThread.worktree || currentThread.repo);
    }
  }

  const home = useRouterStore((s) => !!homeWorkspaceId && underlyingRoute(s).screen === "welcome");
  const taskMode = useHomeTask((s) => home && s.mode === "task");
  const taskChoices = useHomeTask((s) => s.choices);
  const [taskNames, setTaskNames] = useState(emptyNames);

  async function createHomeTask(text: string) {
    if (busy || attaching || restoring || unavailable || catalogPending) return;
    if (!ready) {
      openProviderSetup(signInRequired ? "sign-in" : undefined);
      return;
    }
    if (needsModel) {
      setError(msg("Select an available model before sending."));
      return;
    }
    if (taskChoices.length < 2) {
      setError(msg("Choose at least two repositories"));
      return;
    }
    const origin = useRouterStore.getState().route;
    setBusy(true);
    setError("");
    try {
      const created = await startTask({
        spaceId: activeSpaceId(),
        prompt: reply ? replyPrompt(text, reply, currentProvider?.name || agentLabel(providerID)) : text.trim(),
        attachments,
        agent: { provider: providerID, model: turnModel, permissionMode },
        settings: { mode: permissionMode, effort: effectiveEffort, serviceTier: sendTier, plan: planMode || undefined },
      }, taskChoices, taskNames, (progress) => useHomeTask.setState({ progress }));
      if (!created.queued && attachments.length) {
        const { repo: folder, id: threadId } = created.thread;
        setDraft(folder, threadId, { ...getDraft(folder, threadId), attachments });
      }
      clearDraft(repo, draftId);
      resetHomeTask();
      setTaskNames(emptyNames);
      if (useRouterStore.getState().route === origin) await openTaskChat(created);
    } catch (e) {
      setError(taskError(e));
    } finally {
      useHomeTask.setState({ progress: "" });
      setBusy(false);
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
          ((a.kind === "file" || a.kind === "folder") &&
            Boolean(isAbsoluteFilePath(a.path))),
      );
      if (
        pathUnavailable ||
        readOnly ||
        (!projectless && !repo) ||
        (!text.trim() && !hasAttachment) ||
        attaching ||
        restoring ||
        unavailable ||
        busy ||
        loading ||
        catalogPending
      )
        return;
      if (!allowWhileRunning && running) return;
      if (activeTeam && !settings.orchestrationEnabled) {
        setError(msg("Enable orchestration to start team chats."));
        return;
      }
      if (!ready) {
        openProviderSetup(signInRequired ? "sign-in" : undefined);
        return;
      }
      if (needsModel) {
        setError(msg("Select an available model before sending."));
        return;
      }
      if (activeTeam && !currentThread?.team && teamTemplateStale) {
        setError(
          msg(
            "This team changed in settings. Refresh the team selection before sending.",
          ),
        );
        return;
      }
      const sendSettings = preparation?.settings ?? {
        mode: permissionMode,
        effort: effectiveEffort,
        serviceTier: sendTier,
        plan: planMode || undefined,
      };
      const firstTeam = activeTeam && !currentThread?.team
        ? {
            teamId: activeTeam.id,
            version: activeTeam.version,
            prompt: text.trim(),
            settings: sendSettings,
          }
        : undefined;
      const selection = useTeamSelectionStore.getState();
      if (firstTeam && !selection.begin(attachmentKey, firstTeam)) return;
      if (firstTeam && homeWorkspaceId) {
        void loadLayout(homeWorkspaceId).catch(() => undefined);
      }
      let preparationError: string | undefined;
      setBusy(true);
      setError("");
      const origin = useRouterStore.getState().route;
      let created: Thread | undefined;
      let sent = false;
      try {
        if (!id && checkout && !activeTeam) {
          created = await createChat({
            workspaceId: checkout.id,
            provider: providerID,
            title: "New chat",
          });
        }
        const chatId = id || created?.id;
        const resolvedDelivery = allowWhileRunning
          ? delivery || (settings.chatQueueFollowups ? "queue" : "steer")
          : undefined;
        const request = {
          repo,
          ...(projectless && { projectless: true }),
          id: chatId,
          ...(homeWorkspaceId && activeTeam
            ? { workspaceId: homeWorkspaceId }
            : {}),
          provider: providerID,
          model: turnModel,
          ...(firstTeam
            ? { teamId: firstTeam.teamId, teamVersion: firstTeam.version }
            : {}),
          prompt:
            reply && !retryAttachments
              ? replyPrompt(
                  text,
                  reply,
                  currentProvider?.name || agentLabel(providerID),
                )
              : text.trim(),
          attachments: effectiveAttachments,
          delivery: resolvedDelivery,
          settings: sendSettings,
        };
        if (clarification && (effectiveAttachments.length || reply || planMode || text.trim().startsWith("/"))) {
          throw new Error(msg("Use a plain text clarification or switch back to regular chat."));
        }
        const next = clarification
          ? await api<ThreadSnapshot>("orchestration/team-clarify", {
              threadId: chatId, id: workerSelf.id, prompt: text.trim(),
            })
          : await api<ThreadSnapshot>("thread/send", request).catch(
          async (e: unknown) => {
            if (!(
              e instanceof Error &&
              "code" in e &&
              e.code === "agent_folder_trust_required" &&
              (checkout || projectless)
            )) {
              throw e;
            }
            const confirmed = await confirmAction({
              title: msg("Trust this folder?"),
              description: checkout ? msg(
                "Allow agents to load settings and hooks in this folder.\n{{v0}}",
                { v0: checkout.path },
              ) : msg("Allow the agent to load settings and hooks in this chat’s private folder."),
              confirmLabel: msg("Trust folder"),
            });
            if (!confirmed) return null;
            if (!checkout) return api<ThreadSnapshot>("thread/send", { ...request, trustScratch: true });
            await api("workspace/agent-trust", {
              workspaceId: checkout.id,
              path: checkout.path,
            });
            return api<ThreadSnapshot>("thread/send", request);
          },
        );
        if (!next) {
          if (firstTeam) focusAfterWake.current = true;
          return;
        }
        sent = true;
        if (clarification) setContinueDispatch("");
        setFollowLatestKey(
          next.thread.id +
            ":" +
            (next.queuedId || next.turns.at(-1)?.id || crypto.randomUUID()),
        );
        if (homeWorkspaceId && activeTeam) created = next.thread;
        const receivedNewerEvents = (useThreadsStore.getState().seqByThread[next.thread.id] || 0) > next.seq;
        if (!receivedNewerEvents && (!homeWorkspaceId || (firstTeam && useRouterStore.getState().route === origin))) {
          hydrateSnapshot(next);
        }
        if (!retryAttachments) {
          const latest = getDraft(repo, draftId);
          if (
            !firstTeam ||
            (latest.prompt === prompt &&
              latest.teamSnapshot?.id === firstTeam.teamId &&
              latest.teamSnapshot.version === firstTeam.version)
          ) {
            clearDraft(repo, draftId);
          }
        }
        if (projectless) {
          if (!id && useRouterStore.getState().route === origin) {
            useRouterStore.getState().navigate({ screen: "projectless", threadId: next.thread.id }, { replace: true });
          }
          return;
        }
        if (homeWorkspaceId) return;
        if (!allowWhileRunning && (!firstTeam || useRouterStore.getState().route === origin)) {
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
        if (firstTeam && !sent) preparationError = message(e) || msg("Could not start the team.");
        else if (homeWorkspaceId && created) setThreadError(created.id, message(e));
        else setError(message(e));
      } finally {
        if (homeWorkspaceId && created) {
          if (!sent) {
            setDraft(repo, created.id, getDraft(repo, draftId));
            clearDraft(repo, draftId);
          }
          if (useRouterStore.getState().route === origin) {
            const tabId = "chat:" + created.id;
            const layout = firstTeam && currentLayout(homeWorkspaceId);
            if (layout && !layout.tabs.some((tab) => tab.id === tabId)) {
              apply(homeWorkspaceId, {
                type: "open",
                tab: makeChatTab(homeWorkspaceId, layout.activeGroupId, created),
              });
            }
            useRouterStore
              .getState()
              .navigate({
                screen: "workspaces",
                workspaceId: homeWorkspaceId,
                tabId,
              });
          }
        }
        if (firstTeam) selection.finish(attachmentKey, firstTeam, preparationError);
        setBusy(false);
      }
    },
    [
      attachmentKey,
      clarification,
      workerSelf,
      preparation,
      homeWorkspaceId,
      projectless,
      activeTeam,
      teamTemplateStale,
      settings.orchestrationEnabled,
      currentThread?.team,
      draftId,
      getDraft,
      setDraft,
      setThreadError,
      language,
      repo,
      readOnly,
      pathUnavailable,
      prompt,
      reply,
      currentProvider?.name,
      attaching,
      restoring,
      unavailable,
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
      needsModel,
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
    if (pathUnavailable || readOnly || !id || busy) return;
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
  }, [id, busy, hydrateSnapshot, setError, readOnly, pathUnavailable]);

  function removeAttachedDiff() {
    setDraft(repo, draftId, { ...draft, attachment: null });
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
  }, [
    focused,
    visible,
    readOnly,
    pendingApprovals.length,
    approvalsCollapsed,
    running,
    stopping,
    id,
    handleStop,
  ]);

  const { refetch: refetchModels } = modelQuery;
  useEffect(() => {
    if (visible && !running && refused) void refetchModels();
  }, [visible, running, refused, latestError?.id, refetchModels]);
  useEffect(() => {
    if (
      visible &&
      !running &&
      isAntigravityAgent &&
      latestErrorPayload &&
      isAuthenticationFailure(latestErrorPayload)
    ) {
      void refetchModels();
    }
  }, [visible, running, isAntigravityAgent, latestErrorPayload, refetchModels]);

  const showPromptExpanded = Boolean(
    pendingApproval && !readOnly && !approvalsCollapsed,
  );
  const showUsageLimitCard = Boolean(
    !readOnly &&
    !pathUnavailable &&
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

  const composerBlocked =
    pathUnavailable ||
    restoring ||
    (!projectless && !repo) ||
    !providerID ||
    busy ||
    loading ||
    catalogPending;
  const composerDisabled = composerBlocked || !!preparation;
  const initialFocus = useRef(false);
  const opened = useRef(false);
  const openedFrom = useRef<Element | null>(null);
  useEffect(() => {
    opened.current = visible;
    if (!visible) return;
    openedFrom.current = startingUp ? document.body : document.activeElement;
    startingUp = false;
  }, [visible]);
  const focusAfterWake = useRef(false);
  const sleepingEmpty =
    checkout?.isSleeping && hydrated && !hasMessages && !loading && !loadError;
  const emptyChat =
    (projectless && !id) ||
    !!homeWorkspaceId ||
    (currentThread?.status === "idle" && (hydrated || untouched) && !hasMessages && !readOnly);
  const awaitingRepositories = !!currentThread?.queuePaused && currentThread.queuePauseReason === "task" && !!queue?.length;
  const startWorkspace =
    emptyChat && !awaitingRepositories && !pathUnavailable && !loadError && !workerSelf
      ? checkout?.id
      : undefined;
  const startScreen = useRef(false);
  useEffect(() => {
    if (startScreen.current && !startWorkspace && visible) {
      opened.current = true;
      openedFrom.current = document.body;
    }
    startScreen.current = !!startWorkspace;
  }, [startWorkspace, visible]);
  useEffect(() => {
    if (visible && !focused) opened.current = false;
    if (readOnly || composerDisabled || !focused || !visible || settingsOpen || waitingApproval)
      return;
    if (!focusAfterWake.current && !opened.current && (initialFocus.current || !emptyChat)) return;
    const frame = requestAnimationFrame(() => {
      const input = promptInput.current;
      if (!input?.isContentEditable || input.closest("[inert]")) return;
      const active = document.activeElement;
      const moved = (!emptyChat || initialFocus.current) && !focusAfterWake.current && active !== document.body && active !== openedFrom.current;
      initialFocus.current = true;
      opened.current = false;
      focusAfterWake.current = false;
      if (
        document.activeElement?.closest(
          (usingKeyboard() ? "[role=tab], " : "") +
            "input, textarea, [contenteditable=true], [role=menu], [role=dialog], [role=alertdialog], [role=listbox]",
        )
      )
        return;
      if (moved) return;
      input.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [readOnly, emptyChat, composerDisabled, focused, visible, settingsOpen, waitingApproval]);
  const inlineImages = Boolean(currentProvider?.capabilities?.images);
  const effectiveRepo = worktreePath || repo;
  const attachmentOptions = {
    inlineImages,
    onAttach: addAttachment,
    onError: setError,
  };
  function attachFile(file: File) {
    void trackAttachment(
      attachmentKey,
      attachLocalFile(file, attachmentOptions),
    );
  }
  function attachProjectFile(path: string, mentionPrompt?: string) {
    void trackAttachment(
      attachmentKey,
      attachProjectPath(path, {
        ...attachmentOptions,
        repo: effectiveRepo,
        workspaceId: checkout?.id,
        mentionPrompt,
      }),
    );
  }
  const { dropTargetRef, dragActive, dropTargetProps } = useNativeChatFileDrop({
    disabled: readOnly || !visible || composerDisabled,
    onDropFiles: (files) => {
      files.forEach(attachFile);
      promptInput.current?.focus();
    },
    onDropProjectPath: (path) => {
      attachProjectFile(path);
      promptInput.current?.focus();
    },
    onDropLocalPaths: (paths) => {
      for (const path of paths)
        void trackAttachment(
          attachmentKey,
          attachLocalPath(path, attachmentOptions),
        );
      promptInput.current?.focus();
    },
  });

  const editPrompt = useChatAction((text: string, attachments?: Attachment[]) => {
    void replaceDraftFromHistory(id, text, attachments)
      .then(() => promptInput.current?.focus())
      .catch((e) => setError(message(e)));
  });
  const addMediaNotes = useChatAction(async (files: File[], text: string) => {
    for (const file of files) {
      let failure = "";
      await trackAttachment(
        attachmentKey,
        attachLocalFile(file, { ...attachmentOptions, onError: (reason) => { failure = reason; } }),
      );
      if (failure) throw new Error(failure);
    }
    const current = getDraft(repo, draftId);
    setDraft(repo, draftId, {
      ...current,
      prompt: [current.prompt.trimEnd(), text].filter(Boolean).join("\n\n") + "\n",
    });
    promptInput.current?.focus();
  });
  const editHistory = useChatAction(changeHistory);
  const undoTurn = useChatAction((turnId: string) => void undoTurnChanges(turnId));
  const replyToMessage = useChatAction((next: ChatReply) => {
    setReply(next);
    promptInput.current?.focus();
  });
  const retryLoad = useCallback(() => {
    if (id) void loadThread(id);
  }, [id, loadThread]);
  const openTranscriptFile = useChatAction((filePath: string) => {
    if (pathUnavailable || readOnly) return;
    if (onOpenFile) onOpenFile(filePath);
    else onReview(filePath, currentThread ? scopeFromThread(currentThread) : undefined);
  });
  const continueChat = useChatAction(() => {
    if (!pathUnavailable && !readOnly)
      void start("Continue where you left off.", false, []);
  });

  const goalStrip = currentThread?.goal && !preparation ? (
    <GoalStrip
      goal={currentThread.goal}
      running={running}
      clearWhileRunning={["codex", "fake"].includes(currentProvider?.kind ?? "")}
      readOnly={readOnly || pathUnavailable}
      disabled={busy || stopping}
      onAction={(action) => void changeGoal(action)}
    />
  ) : null;

  return (
    <div
      className="relative flex h-full min-h-0 min-w-0 w-full"
      data-chat-thread={id}
      hidden={!shown}
    >
      {handoff && !readOnly && (
        <HandoffDialog
          agents={providers}
          source={currentProvider}
          session={currentThread?.title || ""}
          repo={repo}
          defaultAgent={chatDefaults.provider}
          onCancel={() => setHandoff(false)}
          onStart={async (choice) => {
            if (!checkout && !projectless) return;
            const snap = await api<ThreadSnapshot>("thread/handoff", {
              id,
              provider: choice.provider,
              model: choice.model,
              settings: choice.effort ? { effort: choice.effort } : {},
              handoffContext: choice.context,
            });
            hydrateSnapshot(snap);
            openRelatedChat(snap.thread);
            setHandoff(false);
          }}
        />
      )}
      <div
        ref={dropTargetRef}
        data-native-chat-root="true"
        data-welcome-workspace={homeWorkspaceId}
        data-native-chat-working={running}
        data-chat-width={settings.chatWidth}
        tabIndex={-1}
        className="native-chat-appearance relative flex h-full min-h-0 w-full flex-col bg-chat-canvas focus:outline-none [contain:size]"
        {...dropTargetProps}
      >
        {currentThread?.issue && (
          <Suspense fallback={null}>
            <JiraChatBar issue={currentThread.issue} />
          </Suspense>
        )}
        {paneActions && (
          <div
            className="chat-pane-actions"
            role="toolbar"
            aria-label={msg("Chat actions")}
          >
            {focused &&
              !readOnly &&
              !pathUnavailable &&
              providers.some((provider) => provider.id !== providerID) && (
                <Hint label={msg("Hand off to agent")}>
                  <button
                    aria-label={msg("Hand off to agent")}
                    disabled={!id || !hasMessages || busy || running}
                    onClick={() => setHandoff(true)}
                  >
                    <ArrowRight />
                  </button>
                </Hint>
              )}
            {["claude", "codex"].includes(currentProvider?.kind ?? "") && (
              <Hint label={msg("Continue in terminal")}>
                <button
                  aria-label={msg("Continue in terminal")}
                  disabled={
                    pathUnavailable ||
                    checkout?.isSleeping ||
                    !hasMessages ||
                    busy ||
                    running
                  }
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
                  <Terminal />
                </button>
              </Hint>
            )}
            <DropdownMenu modal={false}>
              <Hint label={msg("Chat settings")}>
                <DropdownMenuTrigger asChild>
                  <button aria-label={msg("Chat settings")}>
                    <Ellipsis />
                  </button>
                </DropdownMenuTrigger>
              </Hint>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{msg("Width")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={settings.chatWidth}
                  onValueChange={(value) => {
                    if (
                      value === "comfortable" ||
                      value === "wide" ||
                      value === "full"
                    )
                      void updateSettings({ chatWidth: value }).catch((e) =>
                        setError(message(e)),
                      );
                  }}
                >
                  {(["Comfortable", "Wide", "Full"] as const).map((label) => (
                    <DropdownMenuRadioItem
                      key={label}
                      value={label.toLowerCase()}
                    >
                      {msg(label)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() =>
                    useRouterStore
                      .getState()
                      .navigate({
                        screen: "settings",
                        settingsSection: "chat-ui",
                      })
                  }
                >
                  {msg("Chat settings")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        {workerSelf?.coordinator && currentThread?.workspaceId && (
          <div className="worker-breadcrumb">
            <button
              type="button"
              onClick={() =>
                openRelatedChat({
                  id: workerSelf.coordinator,
                  title: coordinatorThread?.title || "Coordinator",
                  workspaceId: coordinatorThread?.workspaceId,
                })
              }
            >
              <ArrowLeft size={12} />
              <Hint label={coordinatorThread?.title}>
                <span className="truncate">
                  {currentThread.team ? msg("Coordinator") : coordinatorThread?.title || msg("Coordinator")}
                </span>
              </Hint>
            </button>
            <span className="text-muted-foreground">/</span>
            <span className="truncate font-medium text-foreground">
              {currentThread.team ? shortTaskTitle(workerSelf.title) : workerSelf.title}
            </span>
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
        {pathUnavailable && (
          <div
            className="chat-banner chat-banner-muted mb-4 shrink-0"
            role="status"
          >
            <span className="min-w-0 flex-1">
              {msg(
                "Project folder is unavailable. Chat history is still available.",
              )}
            </span>
            {unavailableProjectId && (
              <button
                type="button"
                className="shrink-0 text-foreground underline underline-offset-2"
                onClick={() => requestProjectLocate(unavailableProjectId)}
              >
                {msg("Locate folder")}
              </button>
            )}
          </div>
        )}
        {unavailable && (
          <div className="error-banner" role="alert">
            {msg(
              "Could not restore {{file}}. Remove it and attach it again before sending.",
              {
                file: unavailable.label || unavailable.path,
              },
            )}
          </div>
        )}
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button
              className="icon-button"
              aria-label={msg("Dismiss agent error")}
              onClick={() => setError("")}
            >
              <X size={14} />
            </button>
          </div>
        )}
        {preparation && (
          <TeamPreparation
            start={preparation}
            attachments={attachments}
            canRetry={!composerBlocked && !readOnly && !attaching && !unavailable && !teamTemplateStale}
            onRetry={() => void start(preparation.prompt)}
            onEdit={() => {
              focusAfterWake.current = true;
              setError("");
              useTeamSelectionStore.getState().finish(attachmentKey, preparation);
            }}
          />
        )}
        {awaitingRepositories && emptyChat && <div className="flex-1" />}
        {!preparation && !sleepingEmpty && !startWorkspace && !(awaitingRepositories && emptyChat) && (!projectless || !!id) && (
          <NativeChatMessageList
            key={currentThread?.id}
            thread={transcriptThread}
            readOnly={readOnly || pathUnavailable}
            approvals={approvals}
            turns={turns}
            followLatestKey={followLatestKey.startsWith(currentThread?.id + ":") ? followLatestKey : undefined}
            checkpoints={checkpoints}
            historyActions={
              !readOnly &&
              !pathUnavailable &&
              !!turns.length &&
              ["fake", "codex", "claude"].includes(currentProvider?.kind || "")
            }
            onEditPrompt={editPrompt}
            onHistory={editHistory}
            onUndoTurn={undoTurn}
            revealMessage={revealMessage}
            onReply={replyToMessage}
            onAddNotes={addMediaNotes}
            running={running}
            loading={loading}
            loadError={loadError}
            onRetryLoad={retryLoad}
            onSetup={openProviderSetup}
            agent={agentLabel(currentProvider?.kind, currentProvider?.name)}
            onOpenFile={openTranscriptFile}
            stopping={stopping}
            onContinue={continueChat}
          />
        )}
        {paused && !readOnly && !pathUnavailable && !showUsageLimitCard && (
          <div className="pause-strip">
            <button
              type="button"
              className="agent-active-link"
              disabled={busy}
              onClick={() => void continuePaused()}
            >
              {msg("Continue paused chat")}
              <ChevronRight size={13} />
            </button>
          </div>
        )}
        {!!currentThread?.workspaceId && (
          <Suspense fallback={null}>
            <Workers
              threadId={id}
              team={
                currentThread.teamRole === "coordinator"
                  ? currentThread.team
                  : undefined
              }
              threadStatus={currentThread.status}
              onError={setError}
              open={(worker) => {
                const ws = routeWorkspace || currentThread.workspaceId!;
                if (
                  currentThread.teamRole === "coordinator" &&
                  worker.workspaceId &&
                  worker.workspaceId !== ws
                ) {
                  useRouterStore
                    .getState()
                    .navigate({
                      screen: "workspaces",
                      workspaceId: worker.workspaceId,
                      tabId: "chat:" + worker.threadId,
                    });
                  return;
                }
                const layout = currentLayout(ws);
                if (!layout) return;
                const coordinatorTab = layout.tabs.find(
                  (tab) =>
                    tab.entityId === id && tab.contentType === "agent-session",
                );
                const group = coordinatorTab?.groupId || layout.activeGroupId;
                const existing = layout.tabs.find(
                  (tab) =>
                    tab.entityId === worker.threadId &&
                    tab.contentType === "agent-session",
                );
                if (existing && existing.groupId !== group) {
                  apply(ws, {
                    type: "focus",
                    group: existing.groupId,
                    id: existing.id,
                  });
                  syncWorkspaceTab(ws);
                  return;
                }
                const tab =
                  existing ||
                  makeChatTab(ws, group, { ...worker, id: worker.threadId });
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
                syncWorkspaceTab(ws);
              }}
            />
          </Suspense>
        )}
        {readOnly && goalStrip}
        {workerSelf?.canClarify && !running && !readOnly && (
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-wrap items-center gap-2 px-3 py-1 text-xs">
            <span className="min-w-0 flex-1 text-muted-foreground">
              {clarification
                ? msg("Your next message continues the original team task.")
                : msg("This attempt ended. A regular message only goes to this chat.")}
            </span>
            <Button size="xs" variant="outline" aria-pressed={!!clarification}
              onClick={() => {
                setContinueDispatch(clarification ? "" : workerSelf.id);
                promptInput.current?.focus();
              }}>
              {clarification ? msg("Use regular chat") : msg("Clarify task")}
            </Button>
          </div>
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
              await api("approval/cancel", { id: approvalId }).catch((e) =>
                setError(message(e)),
              );
            }}
          />
        )}
        {showUsageLimitCard && !showPromptExpanded && (
          <NativeChatUsageLimitCard
            key={id + ":" + (turns.at(-1)?.id ?? "")}
            threadId={id}
            providerKind={currentProvider?.kind || ""}
            agentName={agentLabel(currentProvider?.kind, currentProvider?.name)}
            resetAt={
              currentThread?.usageLimitResetAt || latestErrorPayload?.resetAt
            }
            autoAt={currentThread?.usageLimitAutoAt}
            windowKind={
              currentThread?.usageLimitWindow || latestErrorPayload?.window
            }
            account={
              currentThread?.usageLimitAccount || latestErrorPayload?.account
            }
            errorText={latestErrorPayload?.message}
            canHandoff={providers.some((p) => p.id !== providerID && p.ready)}
            onContinue={() => {
              if (paused) void continuePaused();
              else void start("Continue where you left off.", false, []);
            }}
            onHandoff={() => setHandoff(true)}
            onError={setError}
            joined
          />
        )}
        {checkout?.isSleeping && (
          <div
            className={
              sleepingEmpty
                ? "flex flex-1 flex-col items-center justify-center gap-3 text-ui"
                : "chat-banner chat-banner-muted mb-4 shrink-0"
            }
            role="status"
          >
            <Moon
              className={
                sleepingEmpty
                  ? "size-6 text-muted-foreground"
                  : "size-4 shrink-0"
              }
            />
            <span className={sleepingEmpty ? "font-medium" : "flex-1"}>
              {msg("Workspace is sleeping")}
            </span>
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                focusAfterWake.current = true;
                try {
                  await wakeWorkspaces([checkout.id]);
                } catch {
                  focusAfterWake.current = false;
                  setError(msg("Could not wake the workspace. Try again."));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {msg("Wake")}
            </Button>
          </div>
        )}
        {!readOnly && checkout && !home && !startWorkspace && <TaskChatNotice workspaceId={checkout.id} threadId={id} />}
        {!readOnly && (
          <ChatStart
            task={taskMode ? (
              <HomeTaskForm prompt={prompt} names={taskNames} onNames={setTaskNames} busy={busy} />
            ) : undefined}
            projectless={projectless && !id}
            workspaceId={preparation ? undefined : startWorkspace}
            threadId={id}
            busy={busy}
            onPrompt={(text) => {
              updatePrompt(prompt.trim() ? prompt + "\n" + text : text);
              promptInput.current?.focus();
            }}
          >
            <NativeChatComposer
              goalStrip={goalStrip}
              threadId={id}
              teams={
                canChooseTeam || currentThread?.team
                  ? settings.teams || []
                  : undefined
              }
              team={displayTeam}
              teamRole={currentThread?.teamRole}
              teamLocked={Boolean(currentThread?.team)}
              teamTemplateStale={teamTemplateStale}
              teamTemplateDeleted={teamTemplateDeleted}
              onSelectTeam={(team) => {
                setDraft(repo, draftId, {
                  ...getDraft(repo, draftId),
                  teamSnapshot: team,
                });
                setError("");
              }}
              onManageTeams={() =>
                useRouterStore
                  .getState()
                  .navigate({
                    screen: "settings",
                    settingsSection: "orchestration",
                    target: "teams",
                  })
              }
              onNewChatWithTeam={() => void startNewChatWithTeam()}
              onOpenTeamCoordinator={
                currentThread?.teamRole !== "coordinator" &&
                currentThread?.teamParentId
                  ? () => void openTeamCoordinator()
                  : undefined
              }
              needsSignIn={Boolean(currentProvider && !ready)}
              joinedTop={showUsageLimitCard || Boolean(pendingApproval)}
              onConversationCommand={async (cmd, sidePrompt) => {
                if (pathUnavailable) return;
                if (cmd === "/handoff") {
                  setHandoff(true);
                  return;
                }
                if (cmd === "/goal") {
                  void changeGoal(sidePrompt as GoalAction);
                  return;
                }
                if (["/diff", "/usage", "/copy", "/rename"].includes(cmd)) {
                  void runViewCommand(cmd, sidePrompt);
                  return;
                }
                if (cmd !== "/clear") {
                  const last = turns
                    .filter((t) => t.status !== "reverted")
                    .at(-1);
                  if (last) await changeHistory(last.id, true, sidePrompt);
                  return;
                }
                if (projectless) return openProjectless();
                if (!checkout) return;
                try {
                  const t = await createChat({
                    workspaceId: checkout.id,
                    provider: providerID,
                    model: selectedModel,
                    settings: { mode: permissionMode },
                  });
                  openRelatedChat(t);
                } catch (e) {
                  setError(message(e));
                }
              }}
              inputRef={promptInput}
              value={preparation ? "" : prompt}
              reply={preparation ? undefined : reply}
              onRevealReply={
                replyAvailable
                  ? (messageId) => revealMessage.current?.(messageId)
                  : undefined
              }
              onCancelReply={() => setReply(undefined)}
              promptSuggestion={running || preparation ? "" : promptSuggestion}
              active={focused && visible && !readOnly}
              onChange={updatePrompt}
              onSend={(text) => void (taskMode ? createHomeTask(text) : start(text))}
              createLabel={taskMode ? msg("Create task") : undefined}
              createReady={taskChoices.length > 1 && canNameTask(taskNames, prompt)}
              onStop={() => void handleStop()}
              running={running}
              stopping={stopping}
              disabled={composerDisabled}
              hasMessages={hasMessages || (!!id && !hydrated && !untouched)}
              hasHandoffTarget={providers.some(
                (p) => p.id !== providerID && p.ready,
              )}
              provider={currentProvider}
              model={controls.model}
              needsModel={needsModel}
              onSelectModel={(model) => {
                if (error === msg("Select an available model before sending.")) setError("");
                setDraft(repo, draftId, {
                  ...getDraft(repo, draftId),
                  route: { provider: providerID, model },
                });
              }}
              modelCatalog={catalog}
              loadingModels={loadingModels}
              onRefreshModels={async () => {
                const refreshed = await refetchModels();
                if (refused && refreshed.isSuccess && refreshed.data?.ok &&
                    !refreshed.data.cachedModels && !refreshed.data.signInRequired &&
                    refreshed.data.models.includes(refused)) setRecheckedError(latestError?.id);
              }}
              supportedEfforts={controls.efforts}
              tiers={controls.tiers}
              serviceTier={serviceTier}
              onChangeTier={(next) => {
                const current = getDraft(repo, draftId);
                setDraft(repo, draftId, {
                  ...current,
                  settings: { ...current.settings, serviceTier: next },
                });
              }}
              effort={effectiveEffort}
              onChangeEffort={(next) => {
                const current = getDraft(repo, draftId);
                setDraft(repo, draftId, {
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
                setDraft(repo, draftId, {
                  ...draft,
                  settings: { ...draft.settings, mode: safe },
                });
              }}
              planMode={planMode}
              onTogglePlanMode={(next) => {
                setDraft(repo, draftId, {
                  ...draft,
                  settings: { ...draft.settings, plan: next },
                });
              }}
              workspaceId={checkout?.id}
              repo={worktreePath || repo}
              attaching={attaching}
              missingAttachment={!!unavailable}
              onAttachFile={attachFile}
              onAttachProjectPath={attachProjectFile}
              onAttachmentError={setError}
              attachments={preparation ? [] : attachments.map((a, index) => ({
                id: String(index),
                kind:
                  a.kind === "review_comments"
                    ? "comments"
                    : (a.kind as AttachmentChip["kind"]),
                icon:
                  a.kind === "review_comments"
                    ? "message"
                    : a.kind === "diff"
                      ? "diff"
                      : "file",
                label: isAbsoluteFilePath(a.path)
                  ? a.label || a.path || a.kind
                  : a.path || a.label || a.kind,
                path: a.path,
                mimeType: a.mimeType,
                previewUrl:
                  a.kind === "image" && a.content && a.mimeType
                    ? `data:${a.mimeType};base64,${a.content}`
                    : undefined,
              }))}
              onAddNotes={addMediaNotes}
              onRemoveAttachment={(key) => {
                const index = Number(key);
                if (attachment && index === 0) removeAttachedDiff();
                else {
                  const current = getDraft(repo, draftId);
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
                  setDraft(repo, draftId, {
                    ...current,
                    prompt: nextPrompt,
                    attachments: draftAttachments.filter(
                      (_, i) => i !== draftIndex,
                    ),
                  });
                }
              }}
              queued={queued}
              queuePaused={currentThread?.queuePaused}
              queuePauseReason={currentThread?.queuePauseReason}
              onQueue={(text, delivery) => {
                if (id && !pathUnavailable)
                  void start(text, true, undefined, delivery);
              }}
              onRemoveQueued={(qid) => {
                void api("queue/remove", { id: qid }).catch((e) =>
                  setError(message(e)),
                );
              }}
              onResumeQueue={
                id && !pathUnavailable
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
                      void api("queue/clear", { threadId: id }).catch((e) =>
                        setError(message(e)),
                      );
                    }
                  : undefined
              }
              onSendAllQueued={
                id && !pathUnavailable
                  ? () => {
                      void api<ThreadSnapshot>("queue/send-all", {
                        threadId: id,
                      })
                        .then(hydrateSnapshot)
                        .catch((e) => setError(message(e)));
                    }
                  : undefined
              }
              onRetryQueued={
                id && !pathUnavailable && !awaitingRepositories
                  ? (qid) => {
                      void api<ThreadSnapshot>("queue/retry", {
                        threadId: id,
                        id: qid,
                      })
                        .then(hydrateSnapshot)
                        .catch((e) => setError(message(e)));
                    }
                  : undefined
              }
              onOpenSettings={(targetId) =>
                onSetup(targetId || currentProvider?.id)
              }
            />
          </ChatStart>
        )}
        {dragActive && <NativeChatDropOverlay />}
      </div>
    </div>
  );
}
