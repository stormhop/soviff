import type { Project } from "../../../entities/workspace/model/generated-workspace";
import type { WaitingChat } from "./sidebar-lists";
import type { Row } from "./sidebar-rows";
import type { SidebarTaskRow } from "../../work-task/SidebarTasks";
import type { ProjectlessSidebarItem } from "../ui/ProjectlessHistory";

export type UnifiedSidebarRow =
  | { type: "waiting"; key: "waiting"; chats: WaitingChat[] }
  | { type: "task-heading"; key: "tasks-heading"; count: number }
  | { type: "task"; key: string; row: SidebarTaskRow }
  | { type: "projects-heading"; key: "projects-heading"; count: number }
  | { type: "project-row"; key: string; row: Row }
  | { type: "chats-heading"; key: "chats-heading"; count: number }
  | { type: "projectless"; key: string; item: ProjectlessSidebarItem }
  | { type: "more"; key: string; count: number; expanded: boolean; section: "tasks" | "chats" }
  | { type: "empty-section"; key: string; section: "tasks" | "projects" | "chats" };

export type UnifiedSidebarInput = {
  waiting: WaitingChat[];
  tasks: SidebarTaskRow[];
  projectRows: Row[];
  projectless: ProjectlessSidebarItem[];
  projects: Project[];
  currentTask?: string;
  currentProjectless?: string;
  expandedTasks: boolean;
  expandedChats: boolean;
  chatSearch?: boolean;
  projectsCollapsed?: boolean;
  tasksCollapsed: boolean;
  chatsCollapsed: boolean;
};

const taskLimit = 3;
const chatLimit = 2;

function limited<T>(rows: T[], active: string | undefined, key: (row: T) => string, limit: number, expanded: boolean) {
  if (expanded || rows.length <= limit) return rows;
  const visible = rows.slice(0, limit);
  if (active && !visible.some((row) => key(row) === active)) {
    const opened = rows.find((row) => key(row) === active);
    if (opened) visible[visible.length - 1] = opened;
  }
  return visible;
}

export function buildUnifiedSidebarRows(input: UnifiedSidebarInput): UnifiedSidebarRow[] {
  const rows: UnifiedSidebarRow[] = [];
  if (input.waiting.length) rows.push({ type: "waiting", key: "waiting", chats: input.waiting });
  rows.push({ type: "task-heading", key: "tasks-heading", count: input.tasks.length });
  const visibleTasks = limited(input.tasks, input.currentTask, (row) => row.task.id, taskLimit, input.expandedTasks);
  if (!input.tasksCollapsed) for (const row of visibleTasks) rows.push({ type: "task", key: "task:" + row.task.id, row });
  if (!input.tasksCollapsed && input.tasks.length > taskLimit)
    rows.push({ type: "more", key: "tasks-more", count: input.tasks.length - taskLimit, expanded: input.expandedTasks, section: "tasks" });
  if (!input.tasksCollapsed && !input.tasks.length) rows.push({ type: "empty-section", key: "tasks-empty", section: "tasks" });
  rows.push({ type: "projects-heading", key: "projects-heading", count: input.projects.length });
  if (!input.projectsCollapsed) for (const row of input.projectRows) rows.push({ type: "project-row", key: "project-row:" + row.key, row });
  if (!input.projectsCollapsed && !input.projectRows.length) rows.push({ type: "empty-section", key: "projects-empty", section: "projects" });
  rows.push({ type: "chats-heading", key: "chats-heading", count: input.projectless.length });
  const visibleChats = limited(input.projectless, input.currentProjectless, (row) => row.chat.id, chatLimit, input.expandedChats || !!input.chatSearch);
  if (!input.chatsCollapsed) {
    const abbreviated = visibleChats.length < input.projectless.length;
    for (const item of visibleChats) {
      rows.push({ type: "projectless", key: "projectless:" + item.chat.id, item: abbreviated ? { ...item, header: "" } : item });
    }
  }
  if (!input.chatsCollapsed && !input.chatSearch && input.projectless.length > chatLimit)
    rows.push({ type: "more", key: "chats-more", count: input.projectless.length - chatLimit, expanded: input.expandedChats, section: "chats" });
  if (!input.chatsCollapsed && !input.projectless.length) rows.push({ type: "empty-section", key: "chats-empty", section: "chats" });
  return rows;
}
