import { msg } from "../../../shared/i18n/use-translate";
import { openSidebarTab } from "../../../widgets/right-sidebar/tabs";
import { useWorkspacesStore } from "./workspaces-store";
import { api } from "../../../shared/api/client";
import {
  invalidateRepoQueries,
  queryClient,
  queryKeys,
} from "../../../shared/api/query-client";
import { useRouterStore } from "../../../shared/router/hash-router";
import { requestFocus } from "../../../shared/commands/ui-actions";
import {
  formatComparisonLabel,
  useReviewStore,
  type ReviewContext,
  type ReviewScope,
} from "../../diff/model/review-store";
import type { Query, Snapshot } from "../../diff/model/types";
import { useThreadsStore } from "../../session/model/threads-store";
import { useSettingsStore } from "../../settings/model/settings-store";
import { patchPreview } from "../../../widgets/diff/patch-preview";
import type { SettingsTab } from "../../../pages/settings/ui/settings-navigation";
import { useWorkspaceStore } from "../../ui-layout/model/ui-layout-store";

let openProjectRevision = 0;
let restoring: { folder: string; request: Promise<{ repo: string; needsGit: boolean }> } | undefined;

export function needsProjectRestore(folder: string) {
  return folder !== useWorkspaceStore.getState().activeRepo || !!restoring && restoring.folder !== folder;
}

function restoreProject(folder: string) {
  if (restoring?.folder === folder) return restoring.request;
  const request = api<{ repo: string; needsGit: boolean }>("project/open", {
    repo: folder,
    action: "remember",
  }).finally(() => {
    if (restoring?.request === request) restoring = undefined;
  });
  restoring = { folder, request };
  return request;
}
let reviewRevision = 0;

async function applyReviewQuery(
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
  if (
    revision !== reviewRevision ||
    (options?.isCurrent && !options.isCurrent())
  )
    return snapshot;

  const scope: Query =
    q.mode === "commit"
      ? {
          ...q,
          repo: snapshot.repo,
          head: snapshot.target,
          base: q.base ? snapshot.base : "",
        }
      : { ...q, repo: snapshot.repo };

  queryClient.setQueryData(queryKeys.status(scope), snapshot);

  const nextSourceRepo =
    options?.sourceRepo || (q.repo === previous.repo ? ws.taskSourceRepo : "");
  ws.setTaskSourceRepo(nextSourceRepo);
  if (!nextSourceRepo) {
    ws.setActiveRepo(snapshot.repo);
    ws.setSourceBranch(snapshot.branch);
    ws.rememberRepo(snapshot.repo);
  } else {
    ws.setActiveRepo(nextSourceRepo);
  }

  rev.setQuery(scope, {
    clearFilter: Boolean(
      changingScope || options?.resetFilter || options?.requestedPath,
    ),
    clearHashes: changingScope,
  });

  if (options?.requestedPath) {
    const exists = snapshot.files.some((f) => f.path === options.requestedPath);
    if (exists) {
      rev.setSelected(options.requestedPath);
    } else if (!options.preserveSelection) {
      ws.setToast(msg("No current working diff for {{v0}}", { v0: options.requestedPath }));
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
    openProjectRevision === revision &&
    (!options?.isCurrent || options.isCurrent());
  const ws = useWorkspaceStore.getState();
  const router = useRouterStore.getState();
  const restore = !initialize && options?.keepRoute && router.route.screen !== "review";
  if (!restore) {
    restoring = undefined;
    useWorkspaceStore.setState({ welcomeError: "", welcomeBusy: true, welcomePath: folder, initFolder: "" });
  }
  try {
    const project = await (restore ? restoreProject(folder) : api<{ repo: string; needsGit: boolean }>(
      initialize ? "project/init" : "project/open",
      { repo: folder },
    ));
    if (!isCurrent()) return;
    if (project.needsGit) {
      ws.setWelcomePath(project.repo);
      ws.setInitFolder(project.repo);
      router.navigate({ screen: "welcome" });
      return;
    }
    const prevRepo = ws.activeRepo;
    const route = useRouterStore.getState().route;
    if (restore) {
      const main = Object.values(useWorkspacesStore.getState().byId).find(w => w.isMain && w.path === project.repo);
      useWorkspaceStore.setState((s) => ({
        activeRepo: project.repo,
        sourceBranch: main?.branch ?? "",
        recent: [project.repo, ...s.recent.filter((p) => p !== project.repo)].slice(0, 8),
        taskSourceRepo: "",
        welcomeError: "",
      }));
    } else if (options?.keepRoute && route.screen === "review") {
      ws.setActiveRepo(route.sourceRepo || route.repo || project.repo);
      ws.rememberRepo(route.sourceRepo || route.repo || project.repo);
    } else {
      await applyReviewQuery(
        { repo: project.repo, mode: "working", base: "" },
        { resetFilter: true, isCurrent },
      );
    }
    if (!isCurrent()) return;
    if (prevRepo && prevRepo !== project.repo && !options?.keepRoute) {
      useThreadsStore.getState().setActiveThreadId("");
    }
    if (!options?.keepRoute && router.route.screen === "welcome") {
      router.navigate({ screen: "agent" });
    }
    return project.repo;
  } catch (e) {
    if (!isCurrent()) return;
    const msg = e instanceof Error ? e.message : String(e);
    ws.setWelcomeError(msg);
    useReviewStore.getState().setError(msg);
    if (!ws.activeRepo) {
      router.navigate({ screen: "welcome" });
    }
  } finally {
    if (openProjectRevision === revision && useWorkspaceStore.getState().welcomeBusy) ws.setWelcomeBusy(false);
  }
}

export function openSettingsScreen(
  tab: SettingsTab = "general",
  providerId?: string,
) {
  useRouterStore.getState().navigate({
    screen: "settings",
    tab,
    providerId,
  });
}

export const openSpaceSettings = (id: string) =>
  useRouterStore.getState().navigate({ screen: "settings", settingsSection: `space-${id}` });

export async function startNewThread(targetRepo?: string) {
  const ws = useWorkspaceStore.getState();
  const threads = useThreadsStore.getState();
  const router = useRouterStore.getState();
  const defaultProvider = useSettingsStore.getState().settings.provider;

  let repo = ws.activeRepo;
  if (targetRepo && targetRepo !== repo) {
    const opened = await openProject(targetRepo);
    if (!opened || useWorkspaceStore.getState().activeRepo !== opened) return;
    repo = opened;
  }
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

export function navigateReview(
  query: Query,
  path?: string,
  sourceRepo?: string,
  replace = false,
) {
  const workspace = Object.values(useWorkspacesStore.getState().byId).find(
    (w) => w.path === query.repo,
  );
  if (!workspace) {
    useRouterStore.getState().navigate({ screen: "workspaces" }, { replace });
    return;
  }
  let entity = "diff:" + (query.mode || "working");
  if (query.mode === "task") entity = "diff:base:" + query.base;
  if (query.mode === "branch") entity = "diff:branch:" + query.base;
  if (query.mode === "commit" || query.mode === "turn") {
    entity =
      query.base && query.head
        ? "diff:range:" + query.base + ".." + query.head
        : "diff:commit:" + (query.head || "HEAD");
  }
  void openSidebarTab(
    workspace.id,
    "diff",
    entity,
    path || (entity === "diff:working" ? "Working changes" : entity.slice(5)),
    true,
    false,
    { diffPath: path },
    false,
    replace,
  );
}

export function reviewTask(filePath?: string, scope?: ReviewScope) {
  const ws = useWorkspaceStore.getState();
  const current = useReviewStore.getState().query;
  if (scope?.worktreePath && scope.baseCommit) {
    const task: Query = {
      repo: scope.worktreePath,
      mode: "task",
      base: scope.baseCommit,
    };
    navigateReview(task, filePath, scope.repo);
    return;
  }
  const repo =
    scope?.repo || ws.taskSourceRepo || current.repo || ws.activeRepo;
  if (repo) {
    navigateReview({ repo, mode: "working", base: "" }, filePath);
  }
}

export function showChangesScreen() {
  showRightPanel("Source Control");
}

function getCurrentReviewContext(): ReviewContext | null {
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

export function attachCurrentDiffToComposer(options?: {
  navigateToAgent?: boolean;
  toast?: string;
}) {
  const ctx = getCurrentReviewContext();
  const repo = useWorkspaceStore.getState().activeRepo;
  if (!ctx || !repo) return;
  useThreadsStore.getState().attachReviewContext(repo, ctx);
  if (options?.navigateToAgent) {
    const activeThreadId = useThreadsStore.getState().activeThreadId;
    useRouterStore
      .getState()
      .navigate(
        activeThreadId
          ? { screen: "agent", threadId: activeThreadId }
          : { screen: "agent" },
      );
  }
  if (options?.toast) {
    useWorkspaceStore.getState().setToast(options.toast);
  }
  requestFocus("composer");
}

export function showRightPanel(panel: string) {
  const route = useRouterStore.getState().route;
  const ws =
    (route.screen === "workspaces" && route.workspaceId) ||
    Object.values(useWorkspacesStore.getState().byId).find(
      (w) => w.path === useWorkspaceStore.getState().activeRepo,
    )?.id ||
    "";
  localStorage.setItem("soviff.right.panel", JSON.stringify(panel));
  localStorage.setItem("soviff.right.panel." + ws, JSON.stringify(panel));
  useWorkspaceStore.getState().setDockOpen(true);
  window.dispatchEvent(
    new CustomEvent("workspace-right-panel", { detail: panel }),
  );
}
export function openCommitPanel() {
  showRightPanel("Source Control");
}
export function refreshCurrentWorkspace() {
  void invalidateRepoQueries(useReviewStore.getState().query.repo);
}
