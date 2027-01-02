import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Layers, MoreHorizontal } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import type { Thread } from "../../entities/session/model/types";
import { memberUsable, taskFolder, taskMembers, useSpaceTasks } from "../../entities/work-task/model/work-tasks";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { taskStatus } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { groupState, SidebarStatus } from "../sidebar/ui/SidebarStatus";
import { openWorkspace } from "../sidebar/ui/WorkspaceMenu";
import { orderTasks, taskProgress } from "./task-progress";
import { TaskMenuItems } from "./TaskMenu";
import "./task-view.css";

export type SidebarTaskRow = { task: Project; members: Workspace[]; state: string; progress: string };

export function SidebarTaskRowView({ row, current }: { row: SidebarTaskRow; current: boolean }) {
  const { task, members, state, progress } = row;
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
        <Layers size={13} />
        <span className="ws-task-text">
          <b>{task.displayName}</b>
          <small data-state={state}>{msg("{{count}} repositories", { count: members.length, defaultValue_one: "{{count}} repository" })}{progress && " · " + progress}</small>
        </span>
        {state !== "idle" && <SidebarStatus state={state} />}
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

export function useSidebarTaskRows(threads: Record<string, Thread>, enabled = true) {
  const tasks = useSpaceTasks();
  const workspaces = useWorkspacesStore((state) => state.byId);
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
      const state = groupState(owned);
      return { task, members, state, active };
    }));
  }, [tasks, threads, workspaces]);
  const usable = rows.flatMap((row) => row.members.filter(memberUsable));
  const ids = usable.map((member) => member.id).sort();
  const changes = usable.map((member) => [member.id, member.head, member.added, member.deleted].join(":")).sort().join();
  const status = useQuery({
    queryKey: ["task-status", ids, changes],
    enabled: enabled && ids.length > 0,
    queryFn: ({ signal }) => taskStatus(ids, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchInterval: 60_000,
    retry: false,
  });
  return useMemo(
    () => rows.map(({ task, members, state, active }) => ({ task, members, active, ...taskProgress(state, members, status.data) })),
    [rows, status.data],
  );
}
