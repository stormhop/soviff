import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Layers, MoreHorizontal, Plus } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import type { Thread } from "../../entities/session/model/types";
import { memberUsable, taskFolder, taskMembers, taskOf, useSpaceTasks } from "../../entities/work-task/model/work-tasks";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { projectSpaceId, useActiveSpace, useSpaces } from "../../entities/space/model/spaces";
import { showAdmission } from "../../pages/onboarding/admission";
import { startHomeTask } from "../../features/work-task/home-mode";
import { taskStatus } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { Hint } from "../../shared/ui/Hint";
import { groupState, SidebarStatus } from "../sidebar/ui/SidebarStatus";
import { openWorkspace } from "../sidebar/ui/WorkspaceMenu";
import { orderTasks, taskProgress } from "./task-progress";
import { TaskMenuItems } from "./TaskMenu";
import "./task-view.css";

function TaskRow({ task, members, state, progress, current }: { task: Project; members: Workspace[]; state: string; progress: string; current: boolean }) {
  const projects = useProjectsStore((store) => store.byId);
  const [menu, setMenu] = useState(false);
  const open = () => {
    const folder = taskFolder(task.id);
    if (folder) openWorkspace(folder.id);
  };
  const names = members.map((member) => projects[member.projectId]?.displayName).filter(Boolean).join(", ");
  return (
    <div
      className="ws-task-row"
      data-current={current || undefined}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu(true);
      }}
    >
      <button type="button" aria-current={current ? "page" : undefined} aria-description={names || undefined} onClick={open}>
        <span className="ws-status-slot">{state === "idle" ? <Layers size={13} /> : <SidebarStatus state={state} />}</span>
        <span className="ws-task-text">
          <b>{task.displayName}</b>
          <small data-state={state}>{msg("{{count}} repositories", { count: members.length, defaultValue_one: "{{count}} repository" })}{progress && " · " + progress}</small>
        </span>
      </button>
      <DropdownMenu modal={false} open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="ws-task-more" aria-label={msg("Actions for ") + task.displayName}><MoreHorizontal size={14} /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="right"><TaskMenuItems task={task} /></DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function SidebarTasks({ threads, currentWorkspaceId }: { threads: Record<string, Thread>; currentWorkspaceId?: string }) {
  const tasks = useSpaceTasks();
  const workspaces = useWorkspacesStore((state) => state.byId);
  const projects = useProjectsStore((state) => state.byId);
  const current = taskOf(workspaces[currentWorkspaceId ?? ""], projects)?.id;
  const rows = useMemo(() => {
    const chats = new Map<string, Thread[]>();
    for (const thread of Object.values(threads)) {
      if (thread.archived || !thread.workspaceId) continue;
      const list = chats.get(thread.workspaceId) ?? [];
      list.push(thread);
      chats.set(thread.workspaceId, list);
    }
    return orderTasks(tasks.map((task) => {
      const members = taskMembers(task.id, workspaces);
      const folder = taskFolder(task.id, workspaces);
      const owned = [folder, ...members].flatMap((workspace) => (workspace ? chats.get(workspace.id) ?? [] : []));
      const active = owned.reduce((last, chat) => (chat.updatedAt > last ? chat.updatedAt : last), task.addedAt);
      return { task, members, state: groupState(owned), active };
    }));
  }, [tasks, threads, workspaces]);
  const usable = rows.flatMap((row) => row.members.filter(memberUsable));
  const ids = usable.map((member) => member.id).sort();
  const changes = usable.map((member) => [member.id, member.head, member.added, member.deleted].join(":")).sort().join();
  const status = useQuery({
    queryKey: ["task-status", ids, changes],
    enabled: ids.length > 0,
    queryFn: ({ signal }) => taskStatus(ids, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchInterval: 60_000,
    retry: false,
  });
  const spaces = useSpaces();
  const space = useActiveSpace();
  const repositories = Object.values(projects).some((project) => project.kind === "git" && !project.hiddenAt && projectSpaceId(project, spaces) === space?.id);
  return (
    <section className="ws-tasks" aria-label={msg("Tasks")}>
      <header className="ws-heading">
        <h2 className="ws-heading-title">{msg("By activity")}</h2>
        <Hint label={msg("New task in several repositories")}>
          <button type="button" aria-label={msg("New task in several repositories")} onClick={() => (repositories ? startHomeTask() : showAdmission())}><Plus size={16} /></button>
        </Hint>
      </header>
      {rows.length ? (
        <div className="ws-tasks-list scrollbar-sleek">
          {rows.map(({ task, members, state }) => (
            <TaskRow key={task.id} task={task} members={members} {...taskProgress(state, members, status.data)} current={task.id === current} />
          ))}
        </div>
      ) : <p className="ws-space-empty">{msg("No tasks in this space yet")}</p>}
    </section>
  );
}
