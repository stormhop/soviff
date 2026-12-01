import { useShallow } from "zustand/react/shallow";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../../shared/api/client";
import { useProvidersQuery, useStatusQuery } from "../../../shared/api/query-client";
import { runCommand } from "../../../shared/commands";
import { useRouterStore } from "../../../shared/router/hash-router";
import {
  buildReviewFeedback,
  formatComparisonLabel,
  useReviewStore,
} from "../../../entities/diff/model/review-store";
import type { Thread } from "../../../entities/session/model/types";
import {
  useThreadsStore,
} from "../../../entities/session/model/threads-store";
import { resolveLightTheme, useSettingsStore } from "../../../entities/settings/model/settings-store";
import {
  openProject,
  openSettingsScreen,
  reviewTask,
  navigateReview,
  selectThread,
  startNewThread,
} from "../../../entities/workspace/model/workspace-actions";
import { selectProjects, useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";
import { renameThread } from "../../../features/thread-header/ui/ThreadActions";
import { ThreadHeader } from "../../../features/thread-header/ui/ThreadHeader";
import { useChangesDockColumn } from "../../../widgets/changes-dock/ui/ChangesDock";
import { patchPreview } from "../../../widgets/diff-viewer/lib/patch-preview";
import { buildSidebarColumn } from "../../../widgets/sidebar/ui/Sidebar";
import type { ShellColumn } from "../../../shared/ui/AppShell";
import { AgentWorkspace } from "./AgentWorkspace";

export function useAgentPageColumns(): ShellColumn[] {
  const screen = useRouterStore((s) => s.route.screen);
  const active = screen === "agent";

  const initializing = useWorkspaceStore((s) => s.initializing);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const recent = useWorkspaceStore((s) => s.recent);
  const taskSourceRepo = useWorkspaceStore((s) => s.taskSourceRepo);
  const sourceBranch = useWorkspaceStore((s) => s.sourceBranch);
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const sidebarWidth = useWorkspaceStore((s) => s.sidebarWidth);
  const setSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth);
  const dockOpen = useWorkspaceStore((s) => s.dockOpen);
  const dockWidth = useWorkspaceStore((s) => s.dockWidth);
  const setDockWidth = useWorkspaceStore((s) => s.setDockWidth);
  const setToast = useWorkspaceStore((s) => s.setToast);

  const settings = useSettingsStore((s) => s.settings);
  const systemLight = useSettingsStore((s) => s.systemLight);
  const light = resolveLightTheme(settings.themeMode, systemLight);

  const query = useReviewStore((s) => s.query);
  const snapshot = useReviewStore((s) => s.snapshot);
  const selected = useReviewStore((s) => s.selected);
  const diff = useReviewStore((s) => s.diff);
  const notes = useReviewStore((s) => s.notes);
  const agentScope = useReviewStore((s) => s.agentScope);

  const activeThreadId = useThreadsStore(s => s.activeThreadId);
  const currentSession = useThreadsStore(s => s.threadsById[activeThreadId] || null);
  const sessions = useThreadsStore(useShallow(s => Object.values(s.threadsById).filter(t => !t.archived)));
  const sessionsByRepo = useMemo(() => {
    const grouped: Record<string,Thread[]> = {};
    for (const t of sessions) (grouped[t.repo] ||= []).push(t);
    for (const list of Object.values(grouped)) list.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
    return grouped;
  }, [sessions]);
  const activeTurns = useThreadsStore(useShallow(s => (s.turnIdsByThread[activeThreadId] || []).map(id => s.turnsById[id])));
  const { data: providers } = useProvidersQuery();
  const providersList = useMemo(() => providers || [], [providers]);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const activeTurnStartedAt = activeTurns.find((turn) => turn.status === "running")?.startedAt;

  useEffect(() => {
    if (!activeTurnStartedAt) {
      setElapsedSeconds(0);
      return;
    }
    const startMs = Date.parse(activeTurnStartedAt);
    if (!Number.isFinite(startMs)) return;
    let timer = 0;
    const tick = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
      timer = window.setTimeout(tick, 1000);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [activeTurnStartedAt]);

  const projects = useMemo(() => selectProjects({ activeRepo, recent }), [activeRepo, recent]);
  const totalDiffStats = {added:currentSession?.added || 0,deleted:currentSession?.deleted || 0};

  const comparison = useMemo(() => formatComparisonLabel(query, snapshot), [query, snapshot]);
  const reviewContext = useMemo(
    () =>
      snapshot && diff && selected
        ? {
            repo: snapshot.repo,
            branch: snapshot.branch,
            head: snapshot.head,
            comparison,
            path: selected,
            diff: patchPreview(diff),
          }
        : null,
    [snapshot, diff, selected, comparison],
  );

  const activeComments = useMemo(
    () => notes.comments.filter((c) => !c.resolved),
    [notes.comments],
  );
  const feedbackText = useMemo(
    () =>
      activeComments.length || notes.summary.trim()
        ? buildReviewFeedback(query, snapshot, notes, taskSourceRepo)
        : "",
    [activeComments.length, notes, query, snapshot, taskSourceRepo],
  );

  const inAgentTask =
    agentScope.repo === activeRepo && Boolean(agentScope.worktreeBranch);
  const visibleBranch = inAgentTask ? agentScope.worktreeBranch : sourceBranch || snapshot?.branch;

  const workspaceQuery = { repo: currentSession?.worktree || activeRepo, mode: "working", base: "" };
  const workspaceStatus = useStatusQuery(workspaceQuery, active && (dockOpen || sidebarOpen));
  const reviewWorkspace = (path?: string) =>
    navigateReview(workspaceQuery, path, currentSession?.worktree ? activeRepo : undefined);

  const sidebarColumn = buildSidebarColumn({
    width: sidebarWidth,
    onResize: setSidebarWidth,
    activeScreen: "agent",
    projects,
    activeRepo,
    sessionsByRepo,
    activeSessionId: activeThreadId,
    reviewCount: workspaceStatus.data?.files.length || 0,
    initializing,
    light,
    onToggleSidebar: () => void runCommand("toggle-sidebar"),
    onNewThread: (repoPath) => startNewThread(repoPath),
    onOpenPalette: () => void runCommand("command-palette"),
    onOpenReview: () => reviewWorkspace(),
    onSelectThread: selectThread,
    onOpenWelcome: () => void runCommand("open-project"),
    onOpenSettings: (tab) => openSettingsScreen(tab || "providers"),
    onToggleTheme: () => void runCommand("toggle-theme"),
  });

  const dockColumn = useChangesDockColumn({
    width: dockWidth,
    onResize: setDockWidth,
    repo: workspaceQuery.repo,
    branch: currentSession?.branch || workspaceStatus.data?.branch || sourceBranch,
    thread: currentSession,
    provider: providersList.find((p) => p.id === (currentSession?.provider || settings.provider)),
    servers: settings.mcpServers,
    snapshot: workspaceStatus.data,
    error: workspaceStatus.error?.message,
    onOpenSettings: () => openSettingsScreen("instructions"),
    onOpenReview: reviewWorkspace,
    onRefresh: () => void workspaceStatus.refetch(),
  });

  const columns: ShellColumn[] = [];
  if (sidebarOpen) columns.push(sidebarColumn);

  columns.push({
    id: "workspace-main",
    kind: "main",
    toolbar: (
      <ThreadHeader
        sidebarOpen={sidebarOpen}
        projects={projects}
        activeRepo={activeRepo}
        branch={visibleBranch || ""}
        session={currentSession}
        dockOpen={dockOpen}

        addedLines={totalDiffStats.added}
        deletedLines={totalDiffStats.deleted}
        elapsedSeconds={elapsedSeconds}
        defaultEditor={settings.defaultEditor}
        onToggleSidebar={() => void runCommand("toggle-sidebar")}
        onNewThread={() => void runCommand("new-thread")}
        onSelectProject={(repoPath) => {
          useRouterStore.getState().navigate({ screen: "agent" });
          void openProject(repoPath);
        }}
        onOpenWelcome={() => void runCommand("open-project")}
        onRenameThread={(title) => {
          if (!currentSession) return;
          renameThread(currentSession,title)
            .then((updated) => {
              useThreadsStore.getState().applyEvent({
                seq: 0,
                threadId: updated.id,
                type: "thread.updated",
                time: updated.updatedAt,
                data: updated,
              });
              setToast(`Renamed to "${updated.title}"`);
            })
            .catch((e) => setToast(e instanceof Error ? e.message : String(e)));
        }}
        onOpenPalette={() => void runCommand("command-palette")}
        onToggleDock={() => void runCommand("toggle-dock")}
        onToast={setToast}
      />
    ),
    body: initializing ? (
      <div className="thread-wrap" role="status" aria-label="Opening workspace">
        <div className="timeline scroll">
          <div className="timeline-inner">
            <div className="skel skel-bubble" />
            <div className="skel-row skel-thread-heading">
              <span className="skel skel-thread-icon" />
              <span className="skel skel-thread-title" />
            </div>
            <div className="skel-stack">
              <span className="skel skel-line-long" />
              <span className="skel skel-line-body" />
              <span className="skel skel-line-end" />
            </div>
          </div>
        </div>
        <div className="composer-dock">
          <div className="composer-inner">
            <div className="composer composer-placeholder">
              <span className="skel skel-prompt" />
              <div className="composer-controls">
                <span className="skel skel-attachment" />
                <span className="skel skel-model-pill" />
                <span className="skel skel-effort-pill" />
                <span className="skel skel-mode-pill" />
                <div className="grow" />
                <span className="skel skel-send" />
              </div>
            </div>
          </div>
        </div>
      </div>
    ) : (
      <div className="agent-stage workspace-fill">
        <AgentWorkspace
          repo={activeRepo}
          hasHead={!!snapshot?.head}
          branch={sourceBranch}
          visible={active}
          providers={providersList}
          onSetup={(id) => openSettingsScreen("providers", id)}
          onOpenFile={reviewWorkspace}
          onOpenInEditor={() => {
            const target = currentSession?.worktree || activeRepo;
            if (!target) return;
            api("system/open-in", { repo: target, text: settings.defaultEditor })
              .then(() => setToast("Opened in editor"))
              .catch((e) => setToast(e instanceof Error ? e.message : String(e)));
          }}
          elapsedSeconds={elapsedSeconds}
          feedback={feedbackText}
          commentCount={activeComments.length}
          reviewContext={reviewContext}
          onReview={reviewTask}
        />
      </div>
    ),
  });

  if (dockOpen) columns.push(dockColumn);

  return active ? columns : [];
}
