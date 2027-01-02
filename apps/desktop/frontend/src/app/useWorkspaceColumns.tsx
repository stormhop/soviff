import { msg } from "../shared/i18n/use-translate";
import type { Workspace } from "../entities/workspace/model/generated-workspace";
import { currentLayout, useTabsStore } from "../entities/workspace-layout/model/tabs-store";
import { WorkspaceTabs, type ChatPaneActions } from "../widgets/tab-group/WorkspaceTabs";
import { useWorkspacesStore } from "../entities/workspace/model/workspaces-store";
import { useProjectsStore } from "../entities/project/model/projects-store";
import { Activity, memo, useCallback, useMemo, useRef, useLayoutEffect, useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { Provider } from "../entities/provider/model/types";
import { useProvidersQuery } from "../shared/api/query-client";
import { underlyingRoute, useRouterStore } from "../shared/router/hash-router";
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
import { buildSidebarColumn } from "../widgets/sidebar/ui/Sidebar";
import type { ShellColumn } from "../widgets/app-shell/ui/AppShell";
import { NativeChatLoadingCue } from "../widgets/native-chat/transcript/NativeChatLoadingCue";
import { ProjectlessChat } from "../widgets/native-chat/view/ProjectlessChat";
import { NativeChatView } from "../widgets/native-chat/view/NativeChatView";
import { useSettingsStore } from "../entities/settings/model/settings-store";
import { useActiveSpace } from "../entities/space/model/spaces";
import { canStartChat } from "../pages/welcome/ui/HomeControls";
import { WelcomeHome } from "../pages/welcome/ui/WelcomeHome";
import { useHomeTask } from "../features/work-task/home-mode";
import { useTask } from "../entities/work-task/model/work-tasks";
import { TaskStrip } from "../widgets/work-task/TaskStrip";
import { useTaskChatColumn } from "../widgets/native-chat/view/TaskChatColumn";

const setupAgent = (id?: string) => openSettingsScreen("agents", id);
const lockedReview = () => {};

function WorkspaceChat({
  threadId, focused, paneActions, homeWorkspaceId, workspaceId, workspacePath, repo, providers, visible, parked,
}: {
  threadId?: string;
  focused: boolean;
  paneActions?: ChatPaneActions;
  homeWorkspaceId?: string;
  workspaceId?: string;
  workspacePath?: string;
  repo: string;
  providers: Provider[];
  visible: boolean;
  parked?: boolean;
}) {
  const thread = useThreadsStore(useShallow(s => {
    if (homeWorkspaceId) return;
    const chat = s.threadsById[threadId || s.activeThreadId];
    if (!chat) return;
    const { workspaceId, workspacePath, repo, worktree, outcome } = chat;
    return { workspaceId, workspacePath, repo, worktree, outcome };
  }));
  const target = thread?.workspacePath || thread?.worktree || workspacePath || repo;
  const project = thread?.worktree ? thread.repo : undefined;
  const openFile = useCallback((path: string) => {
    navigateReview({ repo: target, mode: "working", base: "" }, path, project);
  }, [target, project]);
  if (
    thread?.workspaceId && workspaceId && thread.workspaceId !== workspaceId &&
    thread.workspaceId !== paneActions?.linkedWorkspaceId
  )
    return <div className="workspace-fill" aria-label={msg("Opening conversation")} />;
  return (
    <NativeChatView
      homeWorkspaceId={homeWorkspaceId}
      threadId={threadId}
      focused={focused}
      paneActions={paneActions}
      repo={thread?.repo || repo}
      visible={visible}
      parked={parked}
      providers={providers}
      onSetup={setupAgent}
      onOpenFile={thread?.outcome ? undefined : openFile}
      onReview={thread?.outcome ? lockedReview : reviewTask}
    />
  );
}

const WorkspaceDock = memo(RightSidebar);

const WorkspacePane = memo(function WorkspacePane({ workspace, repo, providers }: {
  workspace: Workspace;
  repo: string;
  providers: Provider[];
}) {
  const { id, path } = workspace;
  const renderChat = useCallback((threadId: string, focused: boolean, paneActions: ChatPaneActions, visible: boolean) => (
    <WorkspaceChat
      threadId={threadId}
      workspaceId={id}
      workspacePath={path}
      focused={focused}
      paneActions={paneActions}
      repo={repo}
      visible
      parked={!visible}
      providers={providers}
    />
  ), [id, path, repo, providers]);
  const task = useTask(id);
  const taskSplit = useTabsStore(s => !!task && s.layoutByWorktree[id]?.type === "split");
  const tabs = <WorkspaceTabs key={id} nested={!!task} workspaceId={id} path={path} agents={providers} renderChat={renderChat} />;
  return task ? <div className="task-pane" data-split={taskSplit || undefined}><TaskStrip task={task} workspace={workspace} />{tabs}</div> : tabs;
});

function WorkspaceViews({ workspace, providers }: { workspace: Workspace; providers: Provider[] }) {
  const [recent, setRecent] = useState({ current: workspace.id, previous: "" });
  const projects = useProjectsStore(s => s.byId);
  const previous = useWorkspacesStore(s => s.byId[recent.previous]);
  if (recent.current !== workspace.id) {
    const layout = currentLayout(recent.current);
    const keep = layout && layout.tabs.length <= 8 && layout.groups.length <= 2;
    setRecent({ current: workspace.id, previous: keep ? recent.current : "" });
  }
  useEffect(() => {
    if (!recent.previous) return;
    const timer = window.setTimeout(() => setRecent(s => ({ ...s, previous: "" })), 45000);
    return () => window.clearTimeout(timer);
  }, [recent]);
  const panes = [workspace];
  if (previous && previous.id !== workspace.id && !previous.isArchived && !previous.pathUnavailable &&
      !previous.isSleeping && projects[previous.projectId] && !projects[previous.projectId].hiddenAt) {
    panes.push(previous);
  }
  return panes.map(pane => (
    <Activity key={pane.id} mode={pane.id === workspace.id ? "visible" : "hidden"}>
      <WorkspacePane workspace={pane} repo={projects[pane.projectId]?.path ?? pane.path} providers={providers} />
    </Activity>
  ));
}

export function useWorkspaceColumns() {
  const route = useRouterStore(underlyingRoute);
  const active = route.screen === "workspaces";

  const booting = useWorkspaceStore((s) => s.initializing);
  const catalogLoaded = useProjectsStore(s => s.loaded);
  const initializing = booting || !catalogLoaded;
  const onboarding = useSettingsStore(s => s.settings.onboarding);
  const projects = useProjectsStore(s => s.byId);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const sidebarWidth = useWorkspaceStore((s) => s.sidebarWidth);
  const setSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth);
  const dockWidth = useWorkspaceStore((s) => s.dockWidth);
  const setDockWidth = useWorkspaceStore((s) => s.setDockWidth);

  const dockOpen = useWorkspaceStore((s) => s.dockOpen);
  const { data: providers } = useProvidersQuery();
  const providersList = useMemo(() => providers || [], [providers]);
  const taskChat = useTaskChatColumn(route.screen === "tasks" || route.screen === "issue", (id, workspaceId, repo, path) => (
    <WorkspaceChat
      key={id}
      threadId={id}
      workspaceId={workspaceId}
      workspacePath={path}
      repo={repo}
      providers={providersList}
      visible
      focused
    />
  ));

  const space = useActiveSpace();
  const homeTask = useHomeTask(s => s.mode === "task");
  const lastWorkspace = useRef<string | undefined>(undefined);
  const workspace = useWorkspacesStore(({ byId }) => {
    if (route.screen === "projectless") return undefined;
    if (route.screen === "welcome") {
      if (initializing || (onboarding && !onboarding.done)) return undefined;
      const preferred = route.homeWorkspaceId || localStorage.getItem("soviff.focusedWorkspaceId");
      const saved = preferred && byId[preferred];
      const inSpace = (w: Workspace) => !space || projects[w.projectId]?.spaceId === space.id;
      if (saved && canStartChat(saved, projects[saved.projectId]) && (route.homeWorkspaceId || inSpace(saved))) return saved;
      const usable = Object.values(byId).filter(w => canStartChat(w, projects[w.projectId]));
      const local = usable.filter(inSpace);
      const available = space ? local : usable;
      return available.find(w => w.isMain && w.path === activeRepo) ?? available.find(w => w.isMain) ?? available[0];
    }
    if (route.screen === "workspaces") {
      return route.workspaceId ? byId[route.workspaceId] : Object.values(byId).find(w => w.isMain && w.path === activeRepo);
    }
    const id = lastWorkspace.current || localStorage.getItem("soviff.focusedWorkspaceId");
    const saved = id && byId[id];
    if (saved && !saved.isArchived) return saved;
    return Object.values(byId).find(w => w.path === activeRepo && !w.isArchived);
  });
  useLayoutEffect(() => {
    if (active && workspace) lastWorkspace.current = workspace.id;
  }, [active, workspace]);
  const home = route.screen === "welcome" ? workspace : undefined;
  const sidebarColumn = buildSidebarColumn({
    homeWorkspaceId: home?.id,
    width: sidebarWidth,
    onResize: setSidebarWidth,
  });

  const columns: ShellColumn[] = [
    { ...sidebarColumn, open: sidebarOpen },
  ];

  const renderChat = (threadId?: string, focused = true, paneActions?: ChatPaneActions) => (
    <WorkspaceChat
      key={home?.id ?? threadId}
      homeWorkspaceId={home?.id}
      workspaceId={workspace?.id}
      workspacePath={workspace?.path}
      threadId={threadId}
      focused={focused}
      paneActions={paneActions}
      repo={home ? projects[home.projectId].path : activeRepo}
      visible={active || !!home}
      providers={providersList}
    />
  );

  if (route.screen === "projectless") {
    columns.push({
      id: "projectless",
      kind: "main",
      minWidth: 420,
      body: initializing ? <NativeChatLoadingCue label={msg("Opening conversation")} /> : (
        <ProjectlessChat threadId={route.threadId} providers={providersList} onSetup={setupAgent} />
      ),
    });
    return { columns, workspace };
  }

  if (!active && !home) return { columns, workspace, taskChat };

  columns.push({
    id: "workspace-main",
    kind: "main",
    minWidth: 420,
    body: initializing ? (
      <div className="workspace-fill workspace-opening"><NativeChatLoadingCue label={msg("Opening workspace")} /></div>
    ) : home ? renderChat() : (
      workspace ? <WorkspaceViews workspace={workspace} providers={providersList} /> : route.screen === "workspaces" && route.workspaceId ? <WelcomeHome /> : renderChat()

    ),
  });

  if ((workspace && projects[workspace.projectId]?.task) || (home && homeTask)) return { columns, workspace };

  columns.push({id:"right-sidebar",kind:"dock",minWidth:220,maxWidth:2000,width:dockWidth,onResize:setDockWidth,body:initializing ? null : <WorkspaceDock key={workspace?.id} ws={workspace?.id??""} repo={workspace?.path??""} base={workspace?.baseRef??""}/>,open:dockOpen});

  return { columns, workspace };
}
