import { expect, it } from "vitest";
import type { Thread } from "../../../entities/session/model/types";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import type { SidebarTaskRow } from "../../work-task/SidebarTasks";
import type { ProjectlessSidebarItem } from "../ui/ProjectlessHistory";
import { buildUnifiedSidebarRows } from "./unified-sidebar-list";

const task = (id: string) => ({ task: { id, displayName: id } as Project, members: [], state: "idle", progress: "" }) as SidebarTaskRow;
const chat = (id: string) => ({ chat: { id, title: id, updatedAt: "2027-01-01T10:00:00Z" } as Thread, date: new Date("2027-01-01T10:00:00Z"), header: "" }) as ProjectlessSidebarItem;

const build = (options: Partial<Parameters<typeof buildUnifiedSidebarRows>[0]> = {}) => buildUnifiedSidebarRows({
  waiting: [],
  tasks: ["t1", "t2", "t3", "t4"].map(task),
  projectRows: [],
  projectless: ["c1", "c2", "c3"].map(chat),
  projects: [],
  expandedTasks: false,
  expandedChats: false,
  tasksCollapsed: false,
  chatsCollapsed: false,
  ...options,
});

it("keeps the fixed order and shows the active task and chat beyond their row limits", () => {
  const rows = build({ currentTask: "t4", currentProjectless: "c3", waiting: [{ id: "wait", name: "Wait", question: "Approve?", list: "projects" }] });
  expect(rows.map((row) => row.type)).toEqual([
    "waiting", "task-heading", "task", "task", "task", "more", "projects-heading", "empty-section",
    "chats-heading", "projectless", "projectless", "more",
  ]);
  expect(rows.filter(row => row.type === "task").map(row => row.row.task.id)).toEqual(["t1", "t2", "t4"]);
  expect(rows.filter(row => row.type === "projectless").map(row => row.item.chat.id)).toEqual(["c1", "c3"]);
  expect(rows[0].key).toBe("waiting");
  expect(rows[6].key).toBe("projects-heading");
  expect(rows[8].key).toBe("chats-heading");
  expect(rows.filter((row) => row.type === "more").map((row) => [row.section, row.count])).toEqual([["tasks", 1], ["chats", 1]]);
});

it("does not put an active older chat under a newer date when shortening the list", () => {
  const projectless = [{ ...chat("one"), header: "Today" }, { ...chat("two"), header: "Yesterday" }, chat("old")];
  const headers = (expandedChats: boolean) => build({ projectless, expandedChats, currentProjectless: "old" })
    .filter(row => row.type === "projectless").map(row => row.item.header);
  expect(headers(false)).toEqual(["", ""]);
  expect(headers(true)).toEqual(["Today", "Yesterday", ""]);
});

it("adds More rows for truncated sections and removes children from collapsed sections", () => {
  const rows = build();
  expect(rows.filter((row) => row.type === "more").map((row) => [row.section, row.count])).toEqual([["tasks", 1], ["chats", 1]]);
  const collapsed = build({ tasksCollapsed: true, chatsCollapsed: true });
  expect(collapsed.filter((row) => row.type === "task" || row.type === "projectless")).toHaveLength(0);
  expect(collapsed.filter((row) => row.type === "more")).toHaveLength(0);
});

it("keeps a control for returning to the short list after expansion", () => {
  const rows = build({ expandedTasks: true, expandedChats: true });
  expect(rows.filter((row) => row.type === "task")).toHaveLength(4);
  expect(rows.filter((row) => row.type === "projectless")).toHaveLength(3);
  expect(rows.filter(row => row.type === "more" && row.expanded).map(row => row.key)).toEqual(["tasks-more", "chats-more"]);
  const short = build({ tasks: [task("one")], projectless: [chat("one"), chat("two")] });
  expect(short.filter(row => row.type === "more")).toHaveLength(0);
});

it("shows all search results and keeps the tasks toggle independent", () => {
  const rows = build({ chatSearch: true });
  expect(rows.filter(row => row.type === "projectless")).toHaveLength(3);
  expect(rows.filter(row => row.type === "more").map(row => row.key)).toEqual(["tasks-more"]);
});

it("keeps all section actions available in an empty space", () => {
  const rows = build({ tasks: [], projectless: [] });
  expect(rows.map(row => row.key)).toEqual([
    "tasks-heading", "tasks-empty", "projects-heading", "projects-empty", "chats-heading", "chats-empty",
  ]);
  expect(build({ tasks: [], projectless: [], projectsCollapsed: true }).map(row => row.key)).not.toContain("projects-empty");
});
