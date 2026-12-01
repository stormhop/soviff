import { useLayoutEffect, useEffect, useMemo, useRef, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { nativeWindow } from "../platform";
import { api } from "../../shared/api/client";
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
import { useRouterStore } from "../../shared/router/hash-router";
import { useReviewStore } from "../../entities/diff/model/review-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type { ThreadSnapshot } from "../../entities/session/model/types";
import { resolveLightTheme, useSettingsStore } from "../../entities/settings/model/settings-store";
import { openProject } from "../../entities/workspace/model/workspace-actions";
import { selectProjects, useWorkspaceStore } from "../../entities/workspace/model/workspace-store";

function RouterSync() {
  const route = useRouterStore((s) => s.route);
  const initializing = useWorkspaceStore((s) => s.initializing);
  const revision = useRef(0);

  useEffect(() => {
    const sync = () => useRouterStore.getState().syncFromLocation();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  useEffect(() => {
    const currentRevision = ++revision.current;
    const routeScreen = route.screen;
    const routeThreadId = route.screen === "agent" ? route.threadId : undefined;
    const isCurrent = () => {
      const currentRoute = useRouterStore.getState().route;
      return (
        revision.current === currentRevision &&
        currentRoute.screen === routeScreen &&
        (routeScreen !== "agent" ||
          (currentRoute.screen === "agent" && currentRoute.threadId === routeThreadId))
      );
    };
    const threads = useThreadsStore.getState();

    if (initializing) return;
    if (route.screen !== "agent") return;
    if (!route.threadId) {
      threads.setActiveThreadLoading(false);
      return;
    }

    const targetId = route.threadId;
    const current = useThreadsStore.getState();
    const hasSnapshot = Object.prototype.hasOwnProperty.call(current.itemIdsByThread, targetId);
    const knownThread = current.threadsById[targetId];
    if (
      current.activeThreadId === targetId &&
      knownThread &&
      hasSnapshot &&
      knownThread.repo === useWorkspaceStore.getState().activeRepo
    ) {
      return;
    }

    current.setActiveThreadId("");
    current.setActiveThreadLoading(true);
    const syncThread = async () => {
      let thread = knownThread;
      if (!thread) {
        const snapshot = await api<ThreadSnapshot>("thread/get", { id: targetId });
        if (!isCurrent()) return;
        useThreadsStore.getState().hydrateSnapshot(snapshot);
        thread = snapshot.thread;
      }
      if (!isCurrent()) return;
      if (thread.repo !== useWorkspaceStore.getState().activeRepo) {
        await openProject(thread.repo, false, { keepRoute: true, isCurrent });
        if (!isCurrent()) return;
      }
      const store = useThreadsStore.getState();
      store.setActiveThreadId(targetId, true, thread.repo);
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
  }, [route, initializing]);
  return null;
}

function SettingsSync() {
  const themeMode = useSettingsStore((s) => s.settings.themeMode);
  const systemLight = useSettingsStore((s) => s.systemLight);
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  const currentProvider = useSettingsStore((s) => s.settings.provider);
  const { data: providers } = useProvidersQuery();

  useEffect(() => {
    void useSettingsStore.getState().loadSettings();
  }, []);

  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: light)");
    const sync = () => useSettingsStore.getState().setSystemLight(mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const light = resolveLightTheme(themeMode, systemLight);
    document.documentElement.dataset.theme = light ? "light" : "dark";
  }, [themeMode, systemLight]);

  useEffect(() => {
    if (!settingsLoaded || !providers || providers.length === 0) return;
    if (providers.some((p) => p.id === currentProvider)) return;
    const fallback = (providers.find((p) => p.ready) || providers[0])?.id || "";
    if (fallback && fallback !== currentProvider) {
      void useSettingsStore.getState().updateSettings({ provider: fallback });
    }
  }, [settingsLoaded, providers, currentProvider]);

  return null;
}

function WorkspaceBootstrap() {
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const recent = useWorkspaceStore((s) => s.recent);
  const projects = useMemo(() => selectProjects({ activeRepo, recent }), [activeRepo, recent]);

  useEffect(() => {
    const route = useRouterStore.getState().route;
    api<{ repo: string; recent: string[] }>("preferences")
      .then((p) => {
        useWorkspaceStore.getState().setRecent(p.recent || []);
        if (p.repo) {
          return openProject(p.repo, false, { keepRoute: route.screen !== "welcome" });
        }
        if (route.screen !== "agent" || !route.threadId) {
          useRouterStore.getState().navigate({ screen: "welcome" }, { replace: true });
        }
      })
      .catch((e) => {
        useWorkspaceStore.getState().setWelcomeError(e instanceof Error ? e.message : String(e));
        if (route.screen !== "agent" || !route.threadId) {
          useRouterStore.getState().navigate({ screen: "welcome" }, { replace: true });
        }
      })
      .finally(() => {
        useWorkspaceStore.getState().setInitializing(false);
      });
  }, []);

  useEffect(() => {
    if (!projects.length) return;
    const loadRepoThreads = useThreadsStore.getState().loadRepoThreads;
    for (const repoPath of projects) {
      void loadRepoThreads(repoPath).catch(() => {});
    }
  }, [projects]);

  return null;
}

function ReviewDataSync() {
  const route = useRouterStore((s) => s.route);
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
      const repo = route.repo || activeRepo;
      if (!repo) return;
      const scope = { repo, mode: route.mode || "working", base: route.base || "", head: route.head };
      const review = useReviewStore.getState();
      if (
        review.query.repo !== scope.repo ||
        review.query.mode !== scope.mode ||
        review.query.base !== scope.base ||
        (review.query.head || "") !== (("head" in scope && scope.head) || "")
      ) {
        review.setQuery(scope, { clearHashes: true, clearFilter: true });
        review.setSnapshot(queryClient.getQueryData(queryKeys.status(scope)) || null);
        review.setSelected(route.path || "");
      } else if (route.path && route.path !== review.selected) review.setSelected(route.path);
      useWorkspaceStore.getState().setTaskSourceRepo(route.sourceRepo || "");
    } else if (route.screen === "agent" && activeRepo) {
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
  }, [route, threadRepo, worktree, activeRepo, initializing]);

  const statusQuery = useStatusQuery(query);
  const diffQuery = useDiffQuery(query, selected);
  const notesQuery = useNotesQuery(query);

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
    let connected = false;
    let sent = "";
    let request = Promise.resolve();
    const getRepos = () =>
      [
        ...new Set(
          [useReviewStore.getState().query.repo, useWorkspaceStore.getState().activeRepo].filter(Boolean),
        ),
      ].sort();
    const sync = () => {
      const repos = getRepos();
      const key = JSON.stringify(repos);
      if (!connected || sent === key) return;
      sent = key;
      request = request
        .then(async () => {
          if (connected && sent === key) await api("events/subscription", { id: client, repos });
        })
        .catch(() => {
          if (sent === key) sent = "";
        });
    };
    const stopWorkspace = useWorkspaceStore.subscribe(sync);
    const stopReview = useReviewStore.subscribe(sync);
    const unsubscribe = subscribeEvents({
      client,
      getRepos,
      onOpen: () => {
        connected = true;
        sync();
        if (!disconnectedRef.current) return;
        disconnectedRef.current = false;
        const activeThreadId = useThreadsStore.getState().activeThreadId;
        if (activeThreadId) {
          void useThreadsStore.getState().catchUpThread(activeThreadId);
        }
        invalidateRepoQueries();
      },
      onError: () => {
        connected = false;
        sent = "";
        disconnectedRef.current = true;
      },
      onEvent: (ev) => {
        if (ev.type === "repo.changed") {
          const event = ev.data as { repo: string; headChanged: boolean; gitStateChanged: boolean };
          invalidateRepoQueries(event.repo, event.gitStateChanged, event.headChanged);
          if (event.headChanged)
            void queryClient.invalidateQueries({ queryKey: queryKeys.history(event.repo) });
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
      connected = false;
      stopWorkspace();
      stopReview();
      unsubscribe();
    };
  }, []);

  return null;
}

function CommandSync() {
  const screen = useRouterStore((s) => s.route.screen);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const themeMode = useSettingsStore((s) => s.settings.themeMode);
  const systemLight = useSettingsStore((s) => s.systemLight);
  const revisionsOpen = useWorkspaceStore((s) => s.revisionsOpen);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (handleGlobalCommandKey(e)) return;
      if (e.key === "Escape") {
        useReviewStore.getState().setAnchor(null);
        const route = useRouterStore.getState().route;
        if (route.screen === "welcome" && useWorkspaceStore.getState().activeRepo) {
          useRouterStore.getState().goBack({ screen: "agent" });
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
    window.addEventListener("hunklo:command", onNativeCommand);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("hunklo:command", onNativeCommand);
    };
  }, []);

  useEffect(() => {
    if (!nativeWindow) return;
    const menu = commandRegistry.getWailsMenuItems(readCommandContext());
    void api("menu/sync", { menu }).catch(() => {});
  }, [screen, activeRepo, themeMode, systemLight, revisionsOpen]);

  return null;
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
      {children}
    </QueryClientProvider>
  );
}
