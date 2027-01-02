import { MovingPill } from "../../shared/ui/moving-pill";
import { ShellHistory } from "../../shared/ui/shell-history";
import { useEffect, useRef } from "react";
import { Layers, MoreHorizontal, Plus } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { memberUsable, taskFolder, useTaskMembers } from "../../entities/work-task/model/work-tasks";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { openTaskDialog } from "../../features/work-task/task-dialogs";
import { useGitStateQuery } from "../../shared/api/query-client";
import { msg } from "../../shared/i18n/use-translate";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { Hint } from "../../shared/ui/Hint";
import { TabBarActions } from "../app-shell/ui/ShellChrome";
import { WorkspaceLead } from "../app-shell/ui/WorkspaceHeader";
import { groupState, SidebarStatus } from "../sidebar/ui/SidebarStatus";
import { openWorkspace } from "../sidebar/ui/WorkspaceMenu";
import { TaskMenuItems } from "./TaskMenu";
import "./task-view.css";

export function useUncommitted(workspace: Workspace) {
  const { data } = useGitStateQuery(workspace.path, memberUsable(workspace));
  if (!data) return 0;
  return new Set([...(data.staged ?? []), ...(data.unstaged ?? [])].map((file) => file.path)).size + (data.hiddenFiles ?? 0);
}

function useWorkspaceState(workspaceId: string) {
  return useThreadsStore(useShallow((state) =>
    groupState(Object.values(state.threadsById).filter((thread) => thread.workspaceId === workspaceId && !thread.archived))));
}

function RepositoryTab({ workspace, project, active }: { workspace: Workspace; project: Project; active: boolean }) {
  const count = useUncommitted(workspace);
  const state = useWorkspaceState(workspace.id);
  const attention = workspace.setupState === "failed" || workspace.setupState === "needs-trust";
  return (
    <div className="workspace-tab" data-active={active} data-task-repository={workspace.id}>
      <Hint label={project.displayName + (workspace.branch ? " · " + workspace.branch : "")}>
        <button
          type="button"
          role="tab"
          aria-selected={active}
          aria-label={project.displayName}
          aria-description={count ? msg("Uncommitted files: {{count}}", { count }) : undefined}
          onClick={() => openWorkspace(workspace.id)}
        >
          <ProjectBadge project={project} sidebar />
          <span className="tab-name">{project.displayName}</span>
          {attention ? <SidebarStatus state="needs" />
            : state !== "idle" ? <SidebarStatus state={state} />
            : count > 0 && <span className="task-strip-count" aria-hidden="true">{count}</span>}
        </button>
      </Hint>
    </div>
  );
}

export function TaskStrip({ task, workspace }: { task: Project; workspace: Workspace }) {
  const projects = useProjectsStore((state) => state.byId);
  const members = useTaskMembers(task.id);
  const whole = workspace.projectId === task.id;
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [workspace.id, members.length]);
  return (
    <div className="workspace-tab-bar task-strip" data-top data-lead data-focused="true" data-room="wide" aria-label={task.displayName}>
      <ShellHistory />
      <WorkspaceLead workspace={workspace} />
      <div className="workspace-tab-strip pill-host" role="tablist" aria-label={msg("Task repositories")} ref={strip}>
        <div className="workspace-tab" data-active={whole}>
          <Hint label={task.displayName}>
            <button type="button" role="tab" aria-selected={whole} onClick={() => {
              const folder = taskFolder(task.id);
              if (folder) openWorkspace(folder.id);
            }}>
              <Layers size={13} />
              <span className="tab-name">{msg("Whole task")}</span>
            </button>
          </Hint>
        </div>
        <span className="task-strip-divider" aria-hidden="true" />
        {members.map((member) => projects[member.projectId] && (
          <RepositoryTab key={member.id} workspace={member} project={projects[member.projectId]} active={member.id === workspace.id} />
        ))}
        <MovingPill selector=':scope > [data-active="true"]' watch="data-active" />
      </div>
      <Hint label={msg("Add repository…")}>
        <button type="button" aria-label={msg("Add repository…")} onClick={() => openTaskDialog({ kind: "add", taskId: task.id })}><Plus size={15} /></button>
      </Hint>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="task-strip-more" aria-label={msg("Task actions")}><MoreHorizontal size={15} /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end"><TaskMenuItems task={task} /></DropdownMenuContent>
      </DropdownMenu>
      {!whole && <TabBarActions />}
    </div>
  );
}
