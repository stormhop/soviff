import { msg } from "../shared/i18n/use-translate";
import { DockToggle, TitlebarSpacer } from "../widgets/app-shell/ui/ShellChrome";
import { WorkspaceTabs, type ChatPaneActions } from "../widgets/tab-group/WorkspaceTabs";
import { useWorkspacesStore } from "../entities/workspace/model/workspaces-store";
import { useProjectsStore } from "../entities/project/model/projects-store";
import { useMemo } from "react";
import { useProvidersQuery } from "../shared/api/query-client";
import { useRouterStore } from "../shared/router/hash-router";
import {
  buildReviewFeedback,
  formatComparisonLabel,
  useReviewStore,
} from "../entities/diff/model/review-store";
import {
  useThreadsStore,
} from "../entities/session/model/threads-store";
import {
  openSettingsScreen,
  reviewTask,
  navigateReview,
} from "../entities/workspace/model/workspace-actions";
import { useWorkspaceStore } from "../entities/ui-layout/model/ui-layout-store";
import { RightSidebar } from "../widgets/right-sidebar/RightSidebar";
import { useWorkspacePorts } from "../shared/api/ports";
import { patchPreview } from "../widgets/diff/patch-preview";
import { buildSidebarColumn } from "../widgets/sidebar/ui/Sidebar";
import type { ShellColumn } from "../widgets/app-shell/ui/AppShell";
import { NativeChatView } from "../widgets/native-chat/view/NativeChatView";
import { WelcomeHome } from "../pages/welcome/ui/WelcomeHome";

export function useWorkspaceColumns(): ShellColumn[] {
  const screen = useRouterStore((s) => s.route.screen);
  const active = screen === "workspaces";

  const booting = useWorkspaceStore((s) => s.initializing);
  const catalogLoaded = useProjectsStore(s => s.loaded);
  const initializing = booting || !catalogLoaded;
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const taskSourceRepo = useWorkspaceStore((s) => s.taskSourceRepo);
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const sidebarWidth = useWorkspaceStore((s) => s.sidebarWidth);
  const setSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth);
  const dockWidth = useWorkspaceStore((s) => s.dockWidth);
  const setDockWidth = useWorkspaceStore((s) => s.setDockWidth);

  const query = useReviewStore((s) => s.query);
  const snapshot = useReviewStore((s) => s.snapshot);
  const selected = useReviewStore((s) => s.selected);
  const diff = useReviewStore((s) => s.diff);
  const notes = useReviewStore((s) => s.notes);

  const activeThreadId = useThreadsStore(s => s.activeThreadId);
  const dockOpen = useWorkspaceStore((s) => s.dockOpen);
  const currentSession = useThreadsStore(s => s.threadsById[activeThreadId] || null);
  const { data: providers } = useProvidersQuery();
  const providersList = useMemo(() => providers || [], [providers]);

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

  const sidebarColumn = buildSidebarColumn({
    width: sidebarWidth,
    onResize: setSidebarWidth,
  });

  const columns: ShellColumn[] = [
    { ...sidebarColumn, open: sidebarOpen },
  ];

  const route = useRouterStore(s => s.route);
  const workspace = useWorkspacesStore(s => route.screen === "workspaces" ? route.workspaceId ? s.byId[route.workspaceId] : Object.values(s.byId).find(w=>w.path===activeRepo && w.isMain) : undefined);
  useWorkspacePorts(workspace?.id??"",false);
  const threadsById = useThreadsStore(s => s.threadsById);
  const renderChat = (threadId?: string, focused = true, paneActions?: ChatPaneActions) => {
    const thread = threadId ? threadsById[threadId] : currentSession;
    if (thread?.workspaceId && workspace && thread.workspaceId !== workspace.id)
      return <div className="workspace-fill" aria-label={msg("Opening conversation")} />;
    const target = thread?.workspacePath || thread?.worktree || workspace?.path || activeRepo;
    const locked = Boolean(thread?.outcome);
    return (
        <NativeChatView
          key={threadId}
          threadId={threadId}
          focused={focused}
          paneActions={paneActions}
          repo={thread?.repo || activeRepo}
          visible={active}
          providers={providersList}
          onSetup={(id) => openSettingsScreen("agents", id)}
          onOpenFile={locked ? undefined : (path) => navigateReview({repo: target, mode:"working",base:""}, path, thread?.worktree ? thread.repo : undefined)}
          feedback={focused ? feedbackText : ""}
          commentCount={focused ? activeComments.length : 0}
          reviewContext={focused ? reviewContext : null}
          onReview={locked ? () => {} : reviewTask}
        />
    );
  };

  if (!active) return columns;

  columns.push({
    id: "workspace-main",
    kind: "main",
    minWidth: 320,
    toolbar: workspace && !initializing ? null : <>{!sidebarOpen && <TitlebarSpacer />}{!dockOpen && <DockToggle />}</>,
    body: initializing ? (
      <div className="workspace-fill workspace-opening" role="status" aria-label={msg("Opening workspace")} />
    ) : (
      workspace ? <WorkspaceTabs key={workspace.id} workspaceId={workspace.id} path={workspace.path} agents={providersList} renderChat={renderChat}/> : route.screen === "workspaces" && route.workspaceId ? <WelcomeHome /> : renderChat()

    ),
  });

  columns.push({id:"right-sidebar",kind:"dock",minWidth:220,maxWidth:2000,width:dockWidth,onResize:setDockWidth,toolbar:null,body:initializing ? null : <RightSidebar key={workspace?.id} ws={workspace?.id??""} repo={workspace?.path??""} base={workspace?.baseRef??""}/>,open:dockOpen});

  return columns;
}
