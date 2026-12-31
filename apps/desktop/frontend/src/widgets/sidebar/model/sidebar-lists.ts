import type { SidebarList } from "../../../entities/ui-layout/model/sidebar-list";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { isProjectless } from "../../../entities/session/model/projectless";
import type { Space, Thread } from "../../../entities/session/model/generated";
import { projectSpaceId } from "../../../entities/space/model/spaces";
import { taskOf } from "../../../entities/work-task/model/work-tasks";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { chatSignal, strongerState } from "../ui/SidebarStatus";

export type ListSummary = { count: number; state: string };
export type WaitingChat = { id: string; workspaceId?: string; list: SidebarList; name: string; question: string };

export function summarizeLists({ threads, workspaces, projects, spaces, spaceId, waiting, listed }: {
  threads: Record<string, Thread>;
  workspaces: Record<string, Workspace>;
  projects: Record<string, Project>;
  spaces: Space[];
  spaceId?: string;
  waiting: ReadonlyMap<string, string>;
  listed: (thread: Thread) => boolean;
}) {
  const states: Record<SidebarList, string> = { tasks: "idle", projects: "idle", chats: "idle" };
  const projectStates = new Map<string, string>();
  let free = 0;
  const chats: WaitingChat[] = [];
  const add = (list: SidebarList, thread: Thread, name: string, projectId?: string) => {
    const question = waiting.get(thread.id);
    const state = chatSignal(thread, list !== "projects" || listed(thread), question !== undefined);
    states[list] = strongerState(states[list], state);
    if (projectId) projectStates.set(projectId, strongerState(projectStates.get(projectId) ?? "idle", state));
    if (question !== undefined) chats.push({ id: thread.id, workspaceId: thread.workspaceId, list, name, question });
  };
  for (const thread of Object.values(threads)) {
    if (isProjectless(thread)) {
      free++;
      add("chats", thread, chatDisplayTitle(thread.title));
      continue;
    }
    const workspace = workspaces[thread.workspaceId ?? ""];
    if (thread.archived || !workspace || workspace.isArchived || workspace.isSleeping) continue;
    const task = taskOf(workspace, projects);
    const owner = task ?? projects[workspace.projectId];
    if (!owner || owner.hiddenAt || projectSpaceId(owner, spaces) !== spaceId) continue;
    add(task ? "tasks" : "projects", thread, owner.displayName, task ? undefined : owner.id);
  }
  const own = Object.values(projects).filter((project) => !project.hiddenAt && projectSpaceId(project, spaces) === spaceId);
  const tasks = new Set(own.filter((project) => project.task).map((project) => project.id));
  for (const workspace of Object.values(workspaces)) {
    if (workspace.isArchived || workspace.isSleeping) continue;
    if (tasks.has(workspace.taskId ?? "")) {
      if (workspace.setupState === "failed" || workspace.setupState === "needs-trust") states.tasks = strongerState(states.tasks, "needs");
    } else if (workspace.isUnread && !tasks.has(workspace.projectId) && own.some((project) => project.id === workspace.projectId)) {
      states.projects = strongerState(states.projects, "unread");
      projectStates.set(workspace.projectId, strongerState(projectStates.get(workspace.projectId) ?? "idle", "unread"));
    }
  }
  const lists: Record<SidebarList, ListSummary> = {
    tasks: { count: tasks.size, state: states.tasks },
    projects: { count: own.length - tasks.size, state: states.projects },
    chats: { count: free, state: states.chats },
  };
  return { lists, waiting: chats, projectStates };
}
