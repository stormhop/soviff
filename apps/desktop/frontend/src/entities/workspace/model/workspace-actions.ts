import { api } from "../../../shared/api/client";
import {
  invalidateRepoQueries,
  queryClient,
  queryKeys,
} from "../../../shared/api/query-client";
import { useRouterStore } from "../../../shared/router/hash-router";
import { requestFocus } from "../../../shared/commands/ui-actions";
import {
  buildReviewFeedback,
  formatComparisonLabel,
  useReviewStore,
  type ReviewContext,
  type ReviewScope,
} from "../../diff/model/review-store";
import type { Query, Snapshot } from "../../diff/model/types";
import { normalizeMode } from "../../harness/model/types";
import type { Provider } from "../../provider/model/types";
import type { ThreadSnapshot } from "../../session/model/types";
import { useThreadsStore } from "../../session/model/threads-store";
import { useSettingsStore } from "../../settings/model/settings-store";
import { patchPreview } from "../../../widgets/diff-viewer/lib/patch-preview";
import type { SettingsTab } from "../../../pages/settings/ui/SettingsScreen";
import { useWorkspaceStore } from "./workspace-store";

let openProjectRevision = 0;
let reviewRevision = 0;

export async function applyReviewQuery(
  q: Query,
  options?: {
    requestedPath?: string;
    sourceRepo?: string;
    preserveSelection?: boolean;
    resetFilter?: boolean;
    isCurrent?: () => boolean;
  },
) {
  const ws = useWorkspaceStore.getState();
  const rev = useReviewStore.getState();
  const revision = ++reviewRevision;
  const previous = rev.query;
  const changingScope =
    q.repo !== previous.repo ||
    q.mode !== previous.mode ||
    q.base !== previous.base ||
    (q.head || "") !== (previous.head || "");

  rev.setError("");
  const snapshot = await queryClient.fetchQuery({
    queryKey: queryKeys.status(q),
    queryFn: ({ signal }) => api<Snapshot>("status", q, signal),
    staleTime: 0,
  });
  if (revision !== reviewRevision || (options?.isCurrent && !options.isCurrent())) return snapshot;

  const scope: Query =
    q.mode === "commit"
      ? { ...q, repo: snapshot.repo, head: snapshot.target, base: q.base ? snapshot.base : "" }
      : { ...q, repo: snapshot.repo };

  queryClient.setQueryData(queryKeys.status(scope), snapshot);

  const nextSourceRepo = options?.sourceRepo || (q.repo === previous.repo ? ws.taskSourceRepo : "");
  ws.setTaskSourceRepo(nextSourceRepo);
  if (!nextSourceRepo) {
    ws.setActiveRepo(snapshot.repo);
    ws.setSourceBranch(snapshot.branch);
    ws.rememberRepo(snapshot.repo);
  } else {
    ws.setActiveRepo(nextSourceRepo);
  }

  rev.setQuery(scope, {
    clearFilter: Boolean(changingScope || options?.resetFilter || options?.requestedPath),
    clearHashes: changingScope,
  });

  if (options?.requestedPath) {
    const exists = snapshot.files.some((f) => f.path === options.requestedPath);
    if (exists) {
      rev.setSelected(options.requestedPath);
    } else if (!options.preserveSelection) {
      ws.setToast(`No current working diff for ${options.requestedPath}`);
    }
  }

  rev.setSnapshot(snapshot);
  ws.setRevisionsOpen(false);
  ws.setInitializing(false);
  return snapshot;
}

export async function openProject(
  folder: string,
  initialize = false,
  options?: { keepRoute?: boolean; isCurrent?: () => boolean },
) {
  const revision = ++openProjectRevision;
  const isCurrent = () =>
    openProjectRevision === revision && (!options?.isCurrent || options.isCurrent());
  const ws = useWorkspaceStore.getState();
  const router = useRouterStore.getState();
  ws.setWelcomeError("");
  ws.setWelcomeBusy(true);
  ws.setWelcomePath(folder);
  ws.setInitFolder("");
  try {
    const project = await api<{ repo: string; needsGit: boolean }>(
      initialize ? "project/init" : "project/open",
      { repo: folder },
    );
    if (!isCurrent()) return;
    if (project.needsGit) {
      ws.setWelcomePath(project.repo);
      ws.setInitFolder(project.repo);
      router.navigate({ screen: "welcome" });
      return;
    }
    const prevRepo = ws.activeRepo;
    if (prevRepo && prevRepo !== project.repo && !options?.keepRoute) {
      useThreadsStore.getState().setActiveThreadId("");
    }
    const route = useRouterStore.getState().route;
    if (options?.keepRoute && route.screen === "review") {
      ws.setActiveRepo(route.sourceRepo || route.repo || project.repo);
      ws.rememberRepo(route.sourceRepo || route.repo || project.repo);
    } else {
      await applyReviewQuery({ repo: project.repo, mode: "working", base: "" }, { resetFilter: true, isCurrent });
    }
    if (!isCurrent()) return;
    if (!options?.keepRoute && router.route.screen === "welcome") {
      router.navigate({ screen: "agent" });
    }
  } catch (e) {
    if (!isCurrent()) return;
    const msg = e instanceof Error ? e.message : String(e);
    ws.setWelcomeError(msg);
    useReviewStore.getState().setError(msg);
    if (!ws.activeRepo) {
      router.navigate({ screen: "welcome" });
    }
  } finally {
    if (openProjectRevision === revision) ws.setWelcomeBusy(false);
  }
}

export async function pickProjectFolder() {
  const ws = useWorkspaceStore.getState();
  try {
    const p = await api<string>("pick");
    if (p) await openProject(p);
  } catch (e) {
    ws.setWelcomeError(e instanceof Error ? e.message : String(e));
  }
}

export function openWelcomeScreen() {
  const ws = useWorkspaceStore.getState();
  ws.setWelcomePath(ws.activeRepo);
  ws.setWelcomeError("");
  useRouterStore.getState().navigate({ screen: "welcome" });
}

export function openSettingsScreen(tab: SettingsTab = "providers", providerId?: string) {
  const currentProvider = providerId || useSettingsStore.getState().settings.provider;
  useRouterStore.getState().navigate({
    screen: "settings",
    tab,
    ...(currentProvider ? { providerId: currentProvider } : {}),
  });
}

export function startNewThread(targetRepo?: string) {
  const ws = useWorkspaceStore.getState();
  const threads = useThreadsStore.getState();
  const router = useRouterStore.getState();
  const defaultProvider = useSettingsStore.getState().settings.provider;

  if (targetRepo && targetRepo !== ws.activeRepo) {
    threads.setActiveThreadId("", true, targetRepo);
    router.navigate({ screen: "agent" });
    void openProject(targetRepo, false, { keepRoute: true });
    requestFocus("composer");
    return;
  }

  const repo = ws.activeRepo;
  threads.setActiveThreadId("", true, repo);
  if (repo) {
    const nextDraft = threads.getDraft(repo, "");
    if (nextDraft.route && nextDraft.route.provider !== defaultProvider) {
      threads.setDraft(repo, "", { ...nextDraft, route: undefined });
    }
  }
  router.navigate({ screen: "agent" });
  requestFocus("composer");
}

export function selectThread(targetRepo: string, threadId: string) {
  const ws = useWorkspaceStore.getState();
  const threads = useThreadsStore.getState();
  threads.setActiveThreadId(targetRepo === ws.activeRepo ? threadId : "", true, targetRepo);
  useRouterStore.getState().navigate({ screen: "agent", threadId });
}

export function useProviderInAgent(providerId: string) {
  void useSettingsStore.getState().updateSettings({ provider: providerId });
  const ws = useWorkspaceStore.getState();
  if (!ws.activeRepo) {
    openWelcomeScreen();
    return;
  }
  startNewThread();
}

export function navigateReview(query: Query, path?: string, sourceRepo?: string, replace = false) {
  const review = useReviewStore.getState();
  review.setError("");
  review.setQuery(query, { clearFilter: true, clearHashes: true });
  const cached = queryClient.getQueryData<Snapshot>(queryKeys.status(query));
  review.setSnapshot(cached || null);
  review.setSelected(path || cached?.files[0]?.path || "");
  useWorkspaceStore.getState().setTaskSourceRepo(sourceRepo || "");
  useRouterStore.getState().navigate({ screen: "review", ...query, path, sourceRepo }, {replace});
}

export function reviewTask(filePath?: string, scope?: ReviewScope) {
  const ws = useWorkspaceStore.getState();
  const current = useReviewStore.getState().query;
  if (scope?.worktreePath && scope.baseCommit) {
    const task: Query = { repo: scope.worktreePath, mode: "task", base: scope.baseCommit };
    navigateReview(task, filePath, scope.repo);
    return;
  }
  const repo = scope?.repo || ws.taskSourceRepo || current.repo || ws.activeRepo;
  if (repo) {
    navigateReview({ repo, mode: "working", base: "" }, filePath);
  }
}

export function showChangesScreen() {
  const repo = useWorkspaceStore.getState().activeRepo;
  const threads = useThreadsStore.getState();
  const thread = threads.threadsById[threads.activeThreadId];
  const worktree = thread?.repo === repo && thread.worktree;
  if (repo) navigateReview({repo:worktree || repo, mode:"working", base:""}, undefined, worktree ? repo : undefined);
}

export function getCurrentReviewContext(): ReviewContext | null {
  const rev = useReviewStore.getState();
  if (!rev.snapshot || !rev.diff || !rev.selected) return null;
  return {
    repo: rev.snapshot.repo,
    branch: rev.snapshot.branch,
    head: rev.snapshot.head,
    comparison: formatComparisonLabel(rev.query, rev.snapshot),
    path: rev.selected,
    diff: patchPreview(rev.diff),
  };
}

export function attachCurrentDiffToComposer(options?: { navigateToAgent?: boolean; toast?: string }) {
  const ctx = getCurrentReviewContext();
  const repo = useWorkspaceStore.getState().activeRepo;
  if (!ctx || !repo) return;
  useThreadsStore.getState().attachReviewContext(repo, ctx);
  if (options?.navigateToAgent) {
    const activeThreadId = useThreadsStore.getState().activeThreadId;
    useRouterStore
      .getState()
      .navigate(activeThreadId ? { screen: "agent", threadId: activeThreadId } : { screen: "agent" });
  }
  if (options?.toast) {
    useWorkspaceStore.getState().setToast(options.toast);
  }
  requestFocus("composer");
}

let sendingReview = false;

export async function sendReviewComments() {
  const ws = useWorkspaceStore.getState();
  const review = useReviewStore.getState();
  const threads = useThreadsStore.getState();
  const repo = ws.taskSourceRepo || ws.activeRepo;
  const id = threads.activeThreadId;
  const current = threads.threadsById[id];
  const target = current?.repo === repo ? current : undefined;
  const defaults = useSettingsStore.getState().settings;
  const draft = threads.getDraft(repo, target?.id || "");
  const comments = review.notes.comments.filter((c) => !c.resolved);
  if (!repo || !comments.length || sendingReview) return;
  const providerId = draft.route?.provider || target?.provider || defaults.provider;
  const provider = queryClient.getQueryData<Provider[]>(queryKeys.providers())?.find((p) => p.id === providerId);
  const settings = { ...target?.settings, ...draft.settings };
  sendingReview = true;
  try {
    const next = await api<ThreadSnapshot>("thread/send", {
      repo, id: target?.id, provider: providerId,
      model: draft.route?.model ?? target?.model,
      isolated: !target && (draft.isolated ?? defaults.worktree) && Boolean(review.snapshot?.head),
      prompt: "Address the review comments.",
      attachments: [{ kind: "review_comments", label: "Review comments",
        content: buildReviewFeedback(review.query, review.snapshot, review.notes, ws.taskSourceRepo) }],
      settings: {
        ...settings, mode: normalizeMode(settings.mode || defaults.mode, provider), effort: settings.effort || defaults.effort,
      },
    });
    threads.hydrateSnapshot(next);
    selectThread(repo, next.thread.id);
  } catch (error) {
    ws.setToast(error instanceof Error ? error.message : String(error));
  } finally {
    sendingReview = false;
  }
}

export async function copyReviewFeedback() {
  const ws = useWorkspaceStore.getState();
  const rev = useReviewStore.getState();
  const text = buildReviewFeedback(rev.query, rev.snapshot, rev.notes, ws.taskSourceRepo);
  try {
    await api("copy", { text });
    ws.setToast("Feedback copied");
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      ws.setToast("Feedback copied");
    } catch (e) {
      rev.setError(e instanceof Error ? e.message : String(e));
    }
  }
}

export function openCommitPanel() {
  useWorkspaceStore.getState().setCommitOpen(true);
  showChangesScreen();
  requestFocus("commit");
}

export function refreshCurrentWorkspace() {
  invalidateRepoQueries(useReviewStore.getState().query.repo);
}
