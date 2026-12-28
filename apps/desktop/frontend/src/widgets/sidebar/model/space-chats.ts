import type { Space, Thread } from "../../../entities/session/model/generated";
import { chatStatus } from "../../../entities/session/model/chat-status";
import { projectSpaceId } from "../../../entities/space/model/spaces";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { sidebarState, statusPriority } from "../ui/SidebarStatus";

export type SpaceChat = { thread: Thread; state: string; question?: string };

const ongoing = ["needs", "blocked", "working"];

export function collectSpaceChats({ threads, workspaces, projects, spaces, openChats, waiting }: {
  threads: Thread[];
  workspaces: Record<string, Workspace>;
  projects: Record<string, Project>;
  spaces: Space[];
  openChats: Record<string, ReadonlySet<string>>;
  waiting: ReadonlyMap<string, string>;
}) {
  const result = new Map<string, SpaceChat[]>();
  for (const thread of threads) {
    const workspace = workspaces[thread.workspaceId ?? ""];
    const project = projects[workspace?.projectId ?? ""];
    if (thread.archived || !project || project.hiddenAt || workspace.isArchived) continue;
    const question = waiting.get(thread.id);
    let state = question === undefined ? sidebarState(chatStatus(thread), thread.unread) : "needs";
    if (state === "failed" && !thread.unread) state = "idle";
    if (!ongoing.includes(state) && !openChats[workspace.id]?.has(thread.id)) continue;
    const space = projectSpaceId(project, spaces);
    const chats = result.get(space) ?? [];
    chats.push({ thread, state, question });
    result.set(space, chats);
  }
  for (const chats of result.values())
    chats.sort((a, b) => statusPriority(b.state) - statusPriority(a.state) || b.thread.updatedAt.localeCompare(a.thread.updatedAt));
  return result;
}

export function visibleSpaces(spaces: Space[], activeId: string, chats: ReadonlyMap<string, SpaceChat[]>, slots: number) {
  const others = spaces.filter((space) => space.id !== activeId && chats.get(space.id)?.some((chat) => chat.state !== "idle"));
  const shown = others.length <= slots ? others : others.slice(0, Math.max(0, slots - 1));
  return { shown, hidden: others.slice(shown.length) };
}
