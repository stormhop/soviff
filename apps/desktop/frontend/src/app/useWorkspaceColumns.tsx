import { msg } from "../shared/i18n/use-translate";
import { WorkspaceTabs, type ChatPaneActions } from "../widgets/tab-group/WorkspaceTabs";
import { useWorkspacesStore } from "../entities/workspace/model/workspaces-store";
import { useProjectsStore } from "../entities/project/model/projects-store";
import { useMemo, useRef, useLayoutEffect } from "react";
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
import { NativeChatView } from "../widgets/native-chat/view/NativeChatView";
import { useSettingsStore } from "../entities/settings/model/settings-store";
import { canStartChat } from "../pages/welcome/ui/HomeControls";
import { WelcomeHome } from "../pages/welcome/ui/WelcomeHome";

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


  const activeThreadId = useThreadsStore(s => s.activeThreadId);
  const dockOpen = useWorkspaceStore((s) => s.dockOpen);
  const currentSession = useThreadsStore(s => s.threadsById[activeThreadId] || null);
  const { data: providers } = useProvidersQuery();
  const providersList = useMemo(() => providers || [], [providers]);

  const lastWorkspace = useRef<string | undefined>(undefined);
  const workspace = useWorkspacesStore(({ byId }) => {
    if (route.screen === "welcome") {
      if (initializing || (onboarding && !onboarding.done)) return undefined;
      const preferred = route.homeWorkspaceId || localStorage.getItem("soviff.focusedWorkspaceId");
      const saved = preferred && byId[preferred];
      if (saved && canStartChat(saved, projects[saved.projectId])) return saved;
      const available = Object.values(byId).filter(w => canStartChat(w, projects[w.projectId]));
      return available.find(w => w.isMain && w.path === activeRepo) ?? available.find(w => w.isMain) ?? available[0];
    }
    if (route.screen === "workspaces") {
      return route.workspaceId ? byId[route.workspaceId] : Object.values(byId).find(w => w.isMain && w.path === activeRepo);
    }
    const id = lastWorkspace.current || localStorage.getItem("soviff.focusedWorkspaceId");
    const saved = id && byId[id];
    if (saved && !saved.isArchived) return saved;
    const routed = "workspaceId" in route && route.workspaceId && byId[route.workspaceId];
    if (routed && !routed.isArchived) return routed;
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

  const threadsById = useThreadsStore(s => s.threadsById);
  const renderChat = (threadId?: string, focused = true, paneActions?: ChatPaneActions) => {
    const thread = home ? null : threadId ? threadsById[threadId] : currentSession;
    if (
      thread?.workspaceId && workspace && thread.workspaceId !== workspace.id &&
      thread.workspaceId !== paneActions?.linkedWorkspaceId
    )
      return <div className="workspace-fill" aria-label={msg("Opening conversation")} />;
    const target = thread?.workspacePath || thread?.worktree || workspace?.path || activeRepo;
    const locked = Boolean(thread?.outcome);
    return (
        <NativeChatView
          key={home?.id ?? threadId}
          homeWorkspaceId={home?.id}
          threadId={threadId}
          focused={focused}
          paneActions={paneActions}
          repo={home ? projects[home.projectId].path : thread?.repo || activeRepo}
          visible={active || !!home}
          providers={providersList}
          onSetup={(id) => openSettingsScreen("agents", id)}
          onOpenFile={locked ? undefined : (path) => navigateReview({repo: target, mode:"working",base:""}, path, thread?.worktree ? thread.repo : undefined)}
          onReview={locked ? () => {} : reviewTask}
        />
    );
  };

  if (!active && !home) return { columns, workspace };

  columns.push({
    id: "workspace-main",
    kind: "main",
    minWidth: 420,
    body: initializing ? (
      <div className="workspace-fill workspace-opening" role="status" aria-label={msg("Opening workspace")} />
    ) : home ? renderChat() : (
      workspace ? <WorkspaceTabs key={workspace.id} workspaceId={workspace.id} path={workspace.path} agents={providersList} renderChat={renderChat}/> : route.screen === "workspaces" && route.workspaceId ? <WelcomeHome /> : renderChat()

    ),
  });

  columns.push({id:"right-sidebar",kind:"dock",minWidth:220,maxWidth:2000,width:dockWidth,onResize:setDockWidth,body:initializing ? null : <RightSidebar key={workspace?.id} ws={workspace?.id??""} repo={workspace?.path??""} base={workspace?.baseRef??""}/>,open:dockOpen});

  return { columns, workspace };
}
