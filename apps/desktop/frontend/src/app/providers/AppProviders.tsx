import { useSpaceAccountsKey } from "../../entities/space/model/spaces";
import { setLanguagePreference, useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { apply, currentLayout, loadLayout, refreshLayouts, useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import {navigateReview} from "../../entities/workspace/model/workspace-actions";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore, workspaceSubscription } from "../../entities/workspace/model/workspaces-store";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { TooltipProvider } from "../../shared/ui/tooltip";
import { Toaster } from "../../shared/ui/sonner";
import { ProjectFolderLocator } from "../../features/project-location/ProjectFolderLocator";
import { ConfirmDialogHost } from "../../shared/ui/confirm-dialog";
import { useLayoutEffect, useEffect, useMemo, useRef, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { nativeWindow } from "../platform";
import { api } from "../../shared/api/client";
import { catalogRevision } from "../../shared/api/workspaces";
import {refreshActivity} from "../../shared/api/activity";
import { subscribeEvents } from "../../shared/api/events";
import {
  invalidateRepoQueries,
  immutableComparison,
  queryClient,
  queryKeys,
  useDiffQuery,
  useNotesQuery,
  useProvidersQuery,
  useStatusQuery,
} from "../../shared/api/query-client";
import {
  commandRegistry,
  handleGlobalCommandKey,
  readCommandContext,
  runCommand,
} from "../../shared/commands";
import { routedThreadId, useRouterStore, type Route } from "../../shared/router/hash-router";
import { useReviewStore } from "../../entities/diff/model/review-store";
import { isProjectless } from "../../entities/session/model/projectless";
import { readChat, relocateProjectChats, useThreadsStore } from "../../entities/session/model/threads-store";
import { resolveAppTheme, resolveLightTheme, useSettingsStore } from "../../entities/settings/model/settings-store";
import { needsProjectRestore, openProject } from "../../entities/workspace/model/workspace-actions";
import { memberUsable, taskMembers, taskOf } from "../../entities/work-task/model/work-tasks";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { createRepoRefresher, type RepoChange } from "../../shared/api/repo-refresh";
import { prefetchIntegrationsStatus } from "../../pages/settings/ui/integrations/prefetch";
import { isAntigravity, type Provider } from "../../entities/provider/model/types";

function RouterSync() {
  const route = useRouterStore((s) => s.route);
  const initializing = useWorkspaceStore((s) => s.initializing);
  const workspaceId = route.screen === "workspaces" ? route.workspaceId : undefined;
  const workspace = useWorkspacesStore(s => workspaceId ? s.byId[workspaceId] : undefined);
  const project = useProjectsStore(s => workspace ? s.byId[workspace.projectId] : undefined);
  const unavailable = project?.pathUnavailable || workspace?.pathUnavailable;
  const path = project?.kind==="folder" || unavailable ? undefined : project?.path;
  const revision = useRef(0);

  useEffect(() => {
    const integrations = window.setTimeout(() => {
      if (document.visibilityState === "visible") void prefetchIntegrationsStatus();
    }, 2500);
    const sync = () => useRouterStore.getState().syncFromLocation();
    const recheckSignIn = () => {
      void queryClient.invalidateQueries({
        predicate: ({ queryKey: [key], state }) =>
          (key === "agent-health" || key === "models") && Boolean((state.data as { signInRequired?: boolean })?.signInRequired),
      }, { cancelRefetch: false });
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("focus", recheckSignIn);
    return () => {
      window.clearTimeout(integrations);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("focus", recheckSignIn);
    };
  }, []);

  useEffect(() => {
    const currentRevision = ++revision.current;
    const isCurrent = () => revision.current === currentRevision && useRouterStore.getState().route === route;
    const threads = useThreadsStore.getState();
    if (initializing || route.screen !== "workspaces") return;
    const targetId = routedThreadId(route);
    if (!targetId) {
      threads.setActiveThreadLoading(false);
      if (workspaceId && threads.activeThreadId) threads.setActiveThreadId("");
      if (project && (project.kind === "folder" || unavailable)) {
        useWorkspaceStore.getState().setActiveRepo(project.path);
        useWorkspaceStore.getState().setSourceBranch("");
      } else if (workspaceId && path && needsProjectRestore(path)) {
        void openProject(path, false, { keepRoute: true, isCurrent });
      }
      return;
    }
    function routeToOwner(owner: string | undefined) {
      if (route.screen !== "workspaces" || !owner || !isCurrent() || (!route.threadId && owner === workspaceId)) return false;
      const tabId = "chat:" + targetId;
      if (workspaceId && owner !== workspaceId) {
        const tab = currentLayout(workspaceId)?.tabs.find((item) => item.id === tabId);
        if (tab?.location?.linkedWorkspaceId === owner) {
          if (!route.threadId) return false;
        } else if (tab) {
          apply(workspaceId, { type: "close", ids: [tabId], forget: true });
        }
      }
      useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: owner, tabId }, { replace: true });
      return true;
    }
    const current = useThreadsStore.getState();
    const hasSnapshot = current.historyBefore[targetId] !== undefined;
    const knownThread = current.threadsById[targetId];
    if (
      current.activeThreadId === targetId &&
      knownThread &&
      hasSnapshot &&
      (!workspaceId || workspaceId === knownThread.workspaceId || currentLayout(workspaceId)) &&
      !needsProjectRestore(knownThread.repo)
    ) {
      routeToOwner(knownThread.workspaceId);
      return;
    }

    if (knownThread && hasSnapshot && knownThread.workspaceId === workspaceId &&
        !needsProjectRestore(knownThread.repo) && !route.threadId) {
      current.setActiveThreadId(targetId, true, knownThread.repo);
      if (current.activeThreadLoading) current.setActiveThreadLoading(false);
      return;
    }
    current.setActiveThreadId("");
    current.setActiveThreadLoading(!hasSnapshot);
    const syncThread = async () => {
      let thread = knownThread;
      if (!thread) {
        const snapshot = await readChat(targetId);
        if (!snapshot || !isCurrent()) return;
        thread = snapshot.thread;
      }
      if (isProjectless(thread)) {
        useRouterStore.getState().navigate({ screen: "projectless", threadId: thread.id }, { replace: true });
        return;
      }
      if (workspaceId && thread.workspaceId && thread.workspaceId !== workspaceId && !route.threadId)
        await loadLayout(workspaceId);
      if (!isCurrent() || routeToOwner(thread.workspaceId)) return;
      const owner = useWorkspacesStore.getState().byId[thread.workspaceId || workspaceId || ""];
      if (!owner) return;
      const ownerProject = useProjectsStore.getState().byId[owner.projectId];
      const repo = ownerProject?.path ?? thread.repo;
      if (owner.kind === "folder" || owner.pathUnavailable || ownerProject?.pathUnavailable) {
        useWorkspaceStore.getState().setActiveRepo(repo);
        useWorkspaceStore.getState().setSourceBranch("");
      } else if (needsProjectRestore(repo)) {
        await openProject(repo, false, { keepRoute: true, isCurrent });
        if (!isCurrent()) return;
      }
      const store = useThreadsStore.getState();
      store.setActiveThreadId(targetId, true, repo);
      if (store.historyBefore[targetId] !== undefined) store.setActiveThreadLoading(false);
    };
    void syncThread().catch((error) => {
      if (!isCurrent()) return;
      const store = useThreadsStore.getState();
      store.setActiveThreadId(targetId);
      store.setActiveThreadLoading(false);
      store.setAgentError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      if (revision.current === currentRevision) revision.current++;
    };
  }, [route, initializing, path, project?.kind, project?.path, unavailable, workspaceId]);
  return null;
}

function SettingsSync() {
  const language = useSettingsStore((s) => s.settings.uiLanguage);
  const uiFontSize = useSettingsStore((s) => s.settings.uiFontSize);
  const chatFontSize = useSettingsStore((s) => s.settings.chatFontSize);
  const loaded = useSettingsStore((s) => s.loaded);
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--text-ui", `${uiFontSize}px`);
    root.setProperty("--chat-font-size", `${chatFontSize}px`);
  }, [uiFontSize, chatFontSize]);
  useLayoutEffect(() => {
    if (loaded) setLanguagePreference(language);
  }, [language, loaded]);
  const themeMode = useSettingsStore((s) => s.settings.themeMode);
  const lightTheme = useSettingsStore((s) => s.settings.lightTheme);
  const darkTheme = useSettingsStore((s) => s.settings.darkTheme);
  const systemLight = useSettingsStore((s) => s.systemLight);
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  const automaticAgent = useSettingsStore(s=>s.settings.automaticAgent);
  const currentProvider = useSettingsStore((s) => s.settings.provider);
  const { data: providers } = useProvidersQuery();
  const projectsLoaded = useProjectsStore((s) => s.loaded);
  const spaceAccounts = useSpaceAccountsKey();
  const knownSpaceAccounts = useRef<string>(undefined);

  useEffect(() => {
    if (!settingsLoaded || !projectsLoaded) return;
    const changed = knownSpaceAccounts.current !== undefined && knownSpaceAccounts.current !== spaceAccounts;
    knownSpaceAccounts.current = spaceAccounts;
    if (changed) void queryClient.invalidateQueries({
      predicate: ({ queryKey }) => /^(hosted-|tasks$|task-comments|review-inbox)/.test(String(queryKey[0])),
    });
  }, [settingsLoaded, projectsLoaded, spaceAccounts]);

  useEffect(() => {
    void useSettingsStore.getState().loadSettings();
  }, []);

  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: light)");
    const sync = () => useSettingsStore.getState().setSystemLight(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useLayoutEffect(() => {
    if (!settingsLoaded) return;
    const appTheme = resolveAppTheme(themeMode, lightTheme, darkTheme, systemLight);
    const light = resolveLightTheme(themeMode, systemLight);
    document.documentElement.classList.toggle("dark", !light);
    document.documentElement.classList.toggle("light", light);
    document.documentElement.dataset.theme = appTheme;
    localStorage.setItem("soviff.themeMode", themeMode);
    localStorage.setItem("soviff.lightTheme", lightTheme || "light");
    localStorage.setItem("soviff.darkTheme", darkTheme || "dark");
  }, [themeMode, lightTheme, darkTheme, systemLight, settingsLoaded]);

  useEffect(() => {
    if (!settingsLoaded || !providers || providers.length === 0) return;
    if (!automaticAgent && providers.some(p=>p.id===currentProvider)) return;
    const fallback = (providers.find((p) => p.ready) || providers[0])?.id || "";
    if (fallback && fallback !== currentProvider) {
      void useSettingsStore.getState().updateSettings({ provider: fallback, automaticAgent: true });
    }
  }, [settingsLoaded, providers, currentProvider, automaticAgent]);

  return null;
}

function isWorkspaceLanding(route: Route) {
  return route.screen === "workspaces" && !route.workspaceId && !route.threadId && !route.tabId;
}

function WorkspaceBootstrap() {
  const settingsReady = useSettingsStore(s => s.loaded);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const catalog = useProjectsStore((s) => s.byId);
  const loaded = useProjectsStore((s) => s.loaded);
  const pending = useRef(new Set<string>());
  const projects = useMemo(() => {
    const paths = new Set(["", activeRepo]);
    for (const project of Object.values(catalog)) if (!project.hiddenAt) paths.add(project.path);
    return [...paths];
  }, [activeRepo, catalog]);

  useEffect(() => {
    if (!settingsReady || !loaded) return;
    const initialRoute = useRouterStore.getState().route;
    const getRoute = () => useRouterStore.getState().route;
    const isCurrent = () => getRoute() === initialRoute;
    const focusedWorkspaceId = localStorage.getItem("soviff.focusedWorkspaceId");
    api<{ repo: string }>("preferences")
      .then(async (p) => {
        const route = getRoute();
        const needsWorkspace = isWorkspaceLanding(route);
        if (!needsWorkspace && (!isCurrent() || route.screen === "workspaces" || route.screen === "welcome")) return;
        if (route.screen === "projectless") return;
        if (route.screen === "review") {
          if (p.repo) return openProject(p.repo, false, { keepRoute: true, isCurrent });
          return;
        }
        const progress = useSettingsStore.getState().settings.onboarding;
        if (needsWorkspace && progress && !progress.done) {
          useRouterStore.getState().navigate({ screen: "welcome" }, { replace: true });
          return;
        }
        const workspaces = Object.values(useWorkspacesStore.getState().byId).filter(w => !w.isArchived && !w.prunable && w.setupState !== "creating");
        const openingWorkspace = isWorkspaceLanding(getRoute());
        if (!openingWorkspace && !isCurrent()) return;
        const target = workspaces.find(w => w.id === focusedWorkspaceId)
          ?? workspaces.find(w => w.isMain && w.path === p.repo)
          ?? workspaces.find(w => w.isMain);
        const tabId = target && target.id === focusedWorkspaceId ? localStorage.getItem("soviff.focusedTabId") || undefined : undefined;
        if (openingWorkspace && target && !tabId && !target.setupLog) {
          await loadLayout(target.id);
          if (!isWorkspaceLanding(getRoute())) return;
          const layout = currentLayout(target.id);
          if (layout && !layout.tabs.length && layout.groups.length === 1) {
            useRouterStore.getState().navigate({ screen: "welcome" }, { replace: true });
            return;
          }
        }
        const workspaceRoute: Route = target
          ? { screen: "workspaces", workspaceId: target.id, tabId }
          : { screen: "welcome" };
        if (openingWorkspace) {
          useRouterStore.getState().navigate(workspaceRoute, { replace: true });
          return;
        }
        useRouterStore.setState({ previousRoute: workspaceRoute });
        const main = workspaces.find(w => w.isMain && w.projectId === target?.projectId);
        if (main?.kind === "folder" || main?.pathUnavailable) {
          useWorkspaceStore.getState().setActiveRepo(main.path);
        } else if (main) {
          return openProject(main.path, false, { keepRoute: true, isCurrent });
        }
      })
      .catch((e) => {
        useWorkspaceStore.getState().setWelcomeError(e instanceof Error ? e.message : String(e));
        if (isWorkspaceLanding(getRoute())) {
          useRouterStore.getState().navigate({ screen: "welcome" }, { replace: true });
        }
      })
      .finally(() => {
        useWorkspaceStore.getState().setInitializing(false);
      });
  }, [settingsReady, loaded]);

  useEffect(() => {
    if (!loaded || !projects.length) return;
    const store = useThreadsStore.getState();
    const missing = projects.filter((path) => !store.loadedRepos[path] && !pending.current.has(path));
    if (!missing.length) return;
    for (const path of missing) pending.current.add(path);
    void store.loadRepoThreads(missing)
      .catch((error) => useWorkspaceStore.getState().setToast(String(error)))
      .finally(() => {
        for (const path of missing) pending.current.delete(path);
      });
  }, [projects, loaded]);

  return null;
}

function ReviewDataSync() {
  const route = useRouterStore((s) => s.route);
  const catalogLoaded = useProjectsStore(s => s.loaded);
  const taskSourceRepo = useWorkspaceStore((s) => s.taskSourceRepo);
  const query = useReviewStore((s) => s.query);
  const selected = useReviewStore((s) => s.selected);
  const threadRepo = useThreadsStore((s) => s.threadsById[s.activeThreadId]?.repo);
  const worktree = useThreadsStore((s) => s.threadsById[s.activeThreadId]?.worktree);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const initializing = useWorkspaceStore((s) => s.initializing);
  useLayoutEffect(() => {
    if (initializing) return;
    if (route.screen === "review") {
      if (!catalogLoaded) return;
      const workspaces = useWorkspacesStore.getState().byId;
      const focused = workspaces[localStorage.getItem("soviff.focusedWorkspaceId") || ""];
      const repo = route.repo || activeRepo || (focused && !focused.isArchived && focused.path) ||
        Object.values(workspaces).find(w => w.isMain && !w.isArchived)?.path || "";
      navigateReview({ repo, mode: route.mode || "working", base: route.base || "", head: route.head }, route.path, route.sourceRepo, true);
      return;
    } else if (route.screen === "workspaces" && activeRepo) {
      const scope = {
        repo: (threadRepo === activeRepo && worktree) || activeRepo,
        mode: "working",
        base: "",
      };
      const review = useReviewStore.getState();
      if (
        review.query.repo !== scope.repo ||
        review.query.mode !== scope.mode ||
        review.query.base !== scope.base ||
        (review.query.head || "") !== (("head" in scope && scope.head) || "")
      ) {
        review.setQuery(scope, { clearHashes: true, clearFilter: true });
        review.setSnapshot(queryClient.getQueryData(queryKeys.status(scope)) || null);
        review.setSelected("");
      }
    }
  }, [route, threadRepo, worktree, activeRepo, initializing, catalogLoaded]);

  const diffTab = useTabsStore(s => route.screen === "workspaces" && !!route.workspaceId &&
    s.tabsByWorktree[route.workspaceId]?.some(tab => tab.id === route.tabId && tab.contentType === "diff"));
  const reviewing = route.screen === "review" || !!diffTab;
  const statusQuery = useStatusQuery(query, reviewing);
  const diffQuery = useDiffQuery(query, selected, reviewing);
  const notesQuery = useNotesQuery(query, reviewing);

  useEffect(() => {
    if (statusQuery.error) {
      useReviewStore.getState().setError(statusQuery.error.message);
      return;
    }
    if (!statusQuery.data || statusQuery.isPlaceholderData) return;
    const currentRoute = useRouterStore.getState().route;
    if (
      query.mode === "commit" &&
      !immutableComparison(query) &&
      currentRoute.screen === "review" &&
      currentRoute.mode === "commit" &&
      statusQuery.data.target
    ) {
      const resolved = {
        ...query,
        head: statusQuery.data.target,
        base: query.base ? statusQuery.data.base : "",
      };
      queryClient.setQueryData(queryKeys.status(resolved), statusQuery.data);
      useRouterStore.getState().navigate({ ...currentRoute, ...resolved }, { replace: true });
    }
    if (!taskSourceRepo) {
      useWorkspaceStore.getState().setSourceBranch(statusQuery.data.branch);
    }
    useReviewStore.getState().setSnapshot(statusQuery.data);
  }, [statusQuery.data, statusQuery.error, statusQuery.isPlaceholderData, query, taskSourceRepo]);

  useEffect(() => {
    if (!selected) {
      useReviewStore.getState().setDiff(null, "");
      return;
    }
    if (diffQuery.data) {
      useReviewStore.getState().setDiff(diffQuery.data, selected);
    } else if (diffQuery.isError) {
      useReviewStore.getState().setDiff(null, selected);
      useReviewStore
        .getState()
        .setError(diffQuery.error instanceof Error ? diffQuery.error.message : String(diffQuery.error));
    }
  }, [selected, diffQuery.data, diffQuery.isError, diffQuery.error]);

  useEffect(() => {
    if (notesQuery.data) {
      useReviewStore.getState().hydrateNotes(notesQuery.data);
    }
  }, [notesQuery.data]);

  return null;
}

function EventStreamSync() {
  const disconnectedRef = useRef(false);

  useEffect(() => {
    const client = crypto.randomUUID();
    const gitRefresh = createRepoRefresher(({ repo, headChanged, gitStateChanged }) => {
      const refreshes = [invalidateRepoQueries(repo)];
      const workspace = Object.values(useWorkspacesStore.getState().byId).find((w) => w.path === repo);
      if (workspace) {
        refreshes.push(queryClient.invalidateQueries({ queryKey: ["scm", workspace.id] }));
        if (headChanged || gitStateChanged) refreshes.push(queryClient.invalidateQueries({ queryKey: ["combined-diff", workspace.id] }));
      }
      return Promise.all(refreshes);
    });
    let connected = false;
    let sent = "";
    let desired = "";
    let request = Promise.resolve();
    const getRepos = () => {
      const route = useRouterStore.getState().route;
      const workspaces = useWorkspacesStore.getState().byId;
      const workspaceId = route.screen === "welcome" ? route.homeWorkspaceId : route.screen === "workspaces" ? route.workspaceId : undefined;
      const workspace = workspaceId ? workspaces[workspaceId] : undefined;
      const owner = workspace && useProjectsStore.getState().byId[workspace.projectId];
      const repos = new Set([workspace?.path || ""]);
      if (route.screen === "workspaces" && owner) {
        repos.add(owner.path);
        const id = routedThreadId(route);
        const thread = id ? useThreadsStore.getState().threadsById[id] : undefined;
        if (thread?.repo) repos.add(thread.repo);
        if (thread?.worktree) repos.add(thread.worktree);
        if (thread?.workspaceId) repos.add(workspaces[thread.workspaceId]?.path ?? "");
      } else {
        repos.add(useWorkspaceStore.getState().activeRepo);
        repos.add(useReviewStore.getState().query.repo);
      }
      const task = taskOf(workspace);
      if (task) for (const member of taskMembers(task.id).slice(0, 24)) if (memberUsable(member)) repos.add(member.path);
      repos.delete("");
      for (const w of Object.values(workspaces)) {
        if (w.pathUnavailable) repos.delete(w.path);
      }
      return [...repos].sort();
    };
    const sync = () => {
      const repos = getRepos();
      const key = JSON.stringify(repos);
      if (!connected || desired === key) return;
      desired = key;
      request = request
        .then(async () => {
          if (!connected || desired !== key || sent === key) return;
          await api("events/subscription", { id: client, repos });
          sent = key;
        })
        .catch(() => {
          sent = "";
          if (desired === key) desired = "";
        });
    };
    const stopRoute=useRouterStore.subscribe(sync);
    const stopCatalog=useWorkspacesStore.subscribe(sync);
    const stopWorkspace = useWorkspaceStore.subscribe((s, prev) => {
      if (s.activeRepo !== prev.activeRepo) sync();
    });
    const stopReview = useReviewStore.subscribe((s, prev) => {
      if (s.query.repo !== prev.query.repo) sync();
    });
    const stopThread = useThreadsStore.subscribe((s, prev) => {
      if (s.activeThreadId !== prev.activeThreadId) sync();
    });
    const recheck = () => {
      if (!connected || document.visibilityState === "hidden") return;
      const repos = getRepos();
      if (repos.length) void api("events/recheck", { repos }).catch(() => {});
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    const catalog = workspaceSubscription();
    let revision: string | undefined;
    let refreshing = false;
    let refreshRequested = false;
    let closed = false;
    let scanTimer: number | undefined;
    let scan: AbortController | undefined;
    const focusedId = () => {
      const route = useRouterStore.getState().route;
      return (route.screen === "workspaces" && route.workspaceId) || localStorage.getItem("soviff.focusedWorkspaceId") || "";
    };
    const refreshCatalog = async (force = false) => {
      refreshRequested ||= force;
      if (refreshing || closed) return;
      refreshing = true;
      try {
        do {
          const requested = refreshRequested;
          refreshRequested = false;
          const initial = revision === undefined;
          const checkRevision = catalogRevision().catch((error) => {
            if (revision !== undefined && !requested) throw error;
            return "";
          });
          if (initial) await catalog.refresh(focusedId());
          const next = await checkRevision;
          if (closed || (!requested && next === revision)) continue;
          if (!initial) await catalog.refresh(focusedId());
          if (closed) return;
          window.clearTimeout(scanTimer);
          scanTimer = window.setTimeout(() => {
            if (!useProjectsStore.getState().ids.length) return;
            scan?.abort();
            const controller = new AbortController();
            scan = controller;
            void api("workspaces/refresh", { workspaceId: focusedId() }, controller.signal).catch(error => {
              if (!controller.signal.aborted) useWorkspaceStore.getState().setToast(String(error));
            });
          }, 600);
          if (revision !== undefined || requested) {
            const workspaces = Object.values(useWorkspacesStore.getState().byId);
            const projects = Object.values(useProjectsStore.getState().byId);
            await Promise.all([
              refreshLayouts(workspaces.map((w) => w.id)),
              useThreadsStore.getState().loadRepoThreads(["", ...projects.map((p) => p.path)]),
            ]);
            const threads = useThreadsStore.getState();
            if (threads.activeThreadId && !requested && next !== revision) {
              await threads.catchUpThread(threads.activeThreadId);
            }
          }
          revision = next;
        } while (refreshRequested && !closed);
      } catch (error) {
        refreshRequested = true;
        throw error;
      } finally {
        refreshing = false;
      }
    };
    const refreshVisibleCatalog = () => {
      if (connected && document.visibilityState === "visible")
        void refreshCatalog().catch(() => undefined);
    };
    const catalogTimer = window.setInterval(() => {
      if (document.hasFocus()) refreshVisibleCatalog();
    }, 5000);
    const refreshLocatedProject = (event: Event) => {
      const detail = (event as CustomEvent<{ previousPath?: string; project?: { path?: string } }>).detail;
      const previousPath = detail?.previousPath || "";
      const nextPath = detail?.project?.path || "";
      const workspace = useWorkspaceStore.getState();
      if (previousPath && nextPath) {
        relocateProjectChats(previousPath, nextPath);
        if (workspace.activeRepo === previousPath) workspace.setActiveRepo(nextPath);
      }
      void refreshCatalog(true).catch(error => workspace.setToast(String(error)));
    };
    window.addEventListener("focus", refreshVisibleCatalog);
    window.addEventListener("soviff-project-located", refreshLocatedProject);
    document.addEventListener("visibilitychange", refreshVisibleCatalog);
    let deltaFrame = 0;
    let deltas: Parameters<ReturnType<typeof useThreadsStore.getState>["applyDeltas"]>[0] = [];
    function flushDeltas() {
      cancelAnimationFrame(deltaFrame);
      deltaFrame = 0;
      useThreadsStore.getState().applyDeltas(deltas);
      deltas = [];
    }
    let offlineTimer: number | undefined;
    void refreshCatalog().catch(error => {
      useWorkspaceStore.getState().setToast(String(error));
      if (!closed && !useProjectsStore.getState().loaded) {
        useWorkspaceStore.getState().setInitializing(false);
        useRouterStore.getState().navigate({ screen: "welcome" }, { replace: true });
      }
    });
    const unsubscribe = subscribeEvents({
      client,
      getRepos,
      onOpen: () => {
        window.clearTimeout(offlineTimer);
        offlineTimer = undefined;
        useThreadsStore.getState().setSseStatus("connected");
        const reconnecting = disconnectedRef.current;
        if (reconnecting) refreshActivity();
        if (reconnecting || revision === undefined) void refreshCatalog(reconnecting).catch(error => useWorkspaceStore.getState().setToast(String(error)));
        connected = true;
        sync();
        if (!disconnectedRef.current) return;
        disconnectedRef.current = false;
        void useThreadsStore.getState().catchUpOpenThreads();
        void invalidateRepoQueries();
      },
      onError: () => {
        connected = false;
        desired = "";
        sent = "";
        disconnectedRef.current = true;
        useThreadsStore.getState().setSseStatus("reconnecting");
        if (offlineTimer === undefined) {
          offlineTimer = window.setTimeout(() => {
            if (!connected) useThreadsStore.getState().setSseStatus("offline");
          }, 5000);
        }
      },
      onEvent: (ev) => {
        if (ev.type === "item.delta") {
          deltas.push(ev);
          if (!deltaFrame) deltaFrame=requestAnimationFrame(flushDeltas);
          return;
        }
        if (deltas.length) flushDeltas();
        refreshActivity(ev.type);
        if (ev.type === "orchestration.worker.closed") {
          window.dispatchEvent(new CustomEvent(ev.type, {detail:ev.data}));
        }
        if (ev.type === "workspace.updated" && !refreshing) {
          const workspace = ev.data as Workspace;
          const previous = useWorkspacesStore.getState().byId[workspace.id];
          if (previous && !!previous.pathUnavailable !== !!workspace.pathUnavailable) refreshRequested = true;
        }
        catalog.event(ev);
        if (ev.type === "turn.completed" || (ev.type === "thread.updated" || ev.type === "thread.deleted") || ev.type === "usage.updated" && !ev.threadId || ev.type === "settings.updated" && (ev.data as {key?: string})?.key === "providerAccounts") {
          void queryClient.invalidateQueries({queryKey: ["usage-stats"]});
        }
        if (ev.type === "usage.updated" && !ev.threadId) {
          void queryClient.invalidateQueries({queryKey: ["status-usage"]});
          const usage = ev.data as { authChanged?: boolean };
          if (usage?.authChanged) {
            const providers = queryClient.getQueryData<Provider[]>(queryKeys.providers()) ?? [];
            for (const { id } of providers.filter(isAntigravity)) {
              void queryClient.invalidateQueries({ queryKey: queryKeys.modelsByProvider(id) });
              void queryClient.invalidateQueries({ queryKey: ["agent-health", id] });
            }
          }
        }
        if (ev.type === "account.sign-in") {
          const { provider, phase } = ev.data as { provider: string; phase?: string };
          void queryClient.invalidateQueries({queryKey: ["managed-account-login", provider]});
          if (phase === "signed-in" || (provider === "antigravity" && phase === "failed")) {
            for (const key of ["agent-health", "models", "account-health", "status-usage", "antigravity-chat-auth"])
              void queryClient.invalidateQueries({queryKey: [key]});
          }
        }
        if (ev.type === "agent.runtime.updated") {
          void queryClient.invalidateQueries({queryKey: ["agent-runtime-status"]});
          if ((ev.data as {published?: boolean})?.published) {
            for (const key of ["providers", "settings-agent-versions", "agent-health", "models", "cli-updates"]) {
              void queryClient.invalidateQueries({queryKey: [key]});
            }
          }
        }
        if (ev.type === "settings.updated") {
          if ((ev.data as {key?: string})?.key === "providerAccounts") {
            for (const key of ["provider-accounts", "account-health", "antigravity-chat-auth", "status-usage", "usage-poll", "agent-health", "models"]) {
              void queryClient.invalidateQueries({queryKey: [key]});
            }
          } else if ((ev.data as {key?: string})?.key === "antigravityChatAuth") {
            for (const key of ["antigravity-chat-auth", "agent-health", "models"]) void queryClient.invalidateQueries({ queryKey: [key] });
          } else {
            void useSettingsStore.getState().loadSettings();
          }
        }
        if (ev.type === "diff.comments.changed") {
          useThreadsStore.getState().advanceSeq(ev.seq);
          const { workspaceId, entityId } = ev.data as {workspaceId: string; entityId: string};
          void queryClient.invalidateQueries({queryKey: ["diff-comments", workspaceId, entityId]});
          void queryClient.invalidateQueries({queryKey: ["workspace-review-notes", workspaceId]});
          return;
        }
        if(ev.type==="fs.changed"){
          useThreadsStore.getState().advanceSeq(ev.seq);
          const {workspaceId,paths}=ev.data as {workspaceId:string;paths:string[]};
          window.dispatchEvent(new CustomEvent("workspace-fs-changed",{detail:{workspaceId,paths}}));
          void queryClient.invalidateQueries({queryKey:["combined-diff",workspaceId],predicate:q=>q.queryKey[3]==="files"||paths.some(p=>p==="."||q.queryKey[3]===p||String(q.queryKey[3]).startsWith(p+"/"))});
          void queryClient.invalidateQueries({ queryKey: ["fs-search", workspaceId], refetchType: "none" });
          const dirs=new Set(paths.flatMap(path=>[path,path.split("/").slice(0,-1).join("/")]));
          void queryClient.invalidateQueries({queryKey:["explorer",workspaceId],predicate:q=>dirs.has(".")||dirs.has(String(q.queryKey[2]))});
          return;
        }
        if(ev.type.startsWith("thread.")||ev.type==="turn.completed")void queryClient.invalidateQueries({queryKey:["sessions"]});
        if (ev.type === "repo.changed") {
          useThreadsStore.getState().advanceSeq(ev.seq);
          const event = ev.data as RepoChange;
          gitRefresh.schedule(event);
          if(event.headChanged)void queryClient.invalidateQueries({queryKey:queryKeys.history(event.repo)});
          return;
        }
        useThreadsStore.getState().applyEvent(ev);
        if (ev.threadId && (ev.type === "turn.completed" || ev.type === "approval.requested")) {
          const id = ev.threadId;
          useThreadsStore.setState((state) => {
            const thread = state.threadsById[id];
            return thread ? { threadsById: { ...state.threadsById, [id]: { ...thread, unread: true } } } : {};
          });
        }
      },
    });
    return () => {
      closed = true;
      connected = false;
      window.clearTimeout(offlineTimer);
      flushDeltas();
      window.clearTimeout(scanTimer);
      scan?.abort();
      catalog.close();
      gitRefresh.dispose();
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
      window.clearInterval(catalogTimer);
      window.removeEventListener("focus", refreshVisibleCatalog);
      window.removeEventListener("soviff-project-located", refreshLocatedProject);
      document.removeEventListener("visibilitychange", refreshVisibleCatalog);
      stopRoute();stopCatalog();stopWorkspace();
      stopReview();
      stopThread();
      unsubscribe();
    };
  }, []);

  return null;
}

function CommandSync() {
  const lastMenu = useRef("");
  const language = useLanguage();
  const shortcuts = useSettingsStore(s => s.settings.shortcutOverrides);
  const screen = useRouterStore((s) => s.route.screen);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const themeMode = useSettingsStore((s) => s.settings.themeMode);
  const systemLight = useSettingsStore((s) => s.systemLight);
  const revisionsOpen = useWorkspaceStore((s) => s.revisionsOpen);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (handleGlobalCommandKey(e)) return;
      if (e.key === "Escape" && !e.defaultPrevented) {
        useReviewStore.getState().setAnchor(null);
        const route = useRouterStore.getState().route;
        if (route.screen === "welcome" && useWorkspaceStore.getState().activeRepo) {
          useRouterStore.getState().goBack({ screen: "workspaces" });
        }
      }
    };
    const onNativeCommand = (e: globalThis.Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id === "string" && id) {
        runCommand(id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    const onOpenFolder = (event: globalThis.Event) => {
      const path = (event as CustomEvent<unknown>).detail;
      if (typeof path === "string" && path) void openProject(path);
    };
    window.addEventListener("soviff:open-folder", onOpenFolder);
    window.addEventListener("soviff:command", onNativeCommand);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("soviff:open-folder", onOpenFolder);
      window.removeEventListener("soviff:command", onNativeCommand);
    };
  }, []);

  useEffect(() => {
    if (!nativeWindow) return;
    const menu = commandRegistry.getWailsMenuItems(readCommandContext());
    const signature = JSON.stringify([language, menu]);
    if (signature === lastMenu.current) return;
    lastMenu.current = signature;
    void api("menu/sync", { menu, language }).catch(() => {
      if (lastMenu.current === signature) lastMenu.current = "";
    });
  }, [screen, activeRepo, themeMode, systemLight, revisionsOpen, shortcuts, language]);

  return null;
}

function ThemedToaster() {
  useLanguage();
  const mode = useSettingsStore(s => s.settings.themeMode);
  const light = useSettingsStore(s => s.systemLight);
  const workspace = useRouterStore(s => s.route.screen === "workspaces");
  return (
    <Toaster
      theme={resolveLightTheme(mode, light) ? "light" : "dark"}
      className={workspace ? "workspace-toaster" : undefined}
      toastOptions={{ closeButtonAriaLabel: msg("Dismiss notification") }}
    />
  );
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterSync />
      <SettingsSync />
      <WorkspaceBootstrap />
      <ReviewDataSync />
      <EventStreamSync />
      <CommandSync />
      <TooltipProvider>{children}</TooltipProvider>
      <ThemedToaster />
      <ConfirmDialogHost />
      <ProjectFolderLocator />
    </QueryClientProvider>
  );
}
