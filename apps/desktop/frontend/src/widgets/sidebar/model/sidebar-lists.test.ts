import { expect, it } from "vitest";
import type { Space, Thread } from "../../../entities/session/model/generated";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { summarizeLists } from "./sidebar-lists";

const spaces = [{ id: "work" }, { id: "home" }] as Space[];
const byId = <T extends { id: string }>(rows: Partial<T>[]) => Object.fromEntries(rows.map((row) => [row.id, row])) as Record<string, T>;
const projects = byId<Project>([
  { id: "billing", displayName: "billing", spaceId: "work" },
  { id: "task", displayName: "EFA-1", spaceId: "work", task: {} },
  { id: "pet", displayName: "pet", spaceId: "home" },
]);
const workspaces = byId<Workspace>([
  { id: "main", projectId: "billing" },
  { id: "folder", projectId: "task", isMain: true },
  { id: "member", projectId: "billing", taskId: "task", setupState: "ready" },
  { id: "pet-main", projectId: "pet" },
]);
const thread = (id: string, workspaceId: string, status = "completed") => ({ id, workspaceId, status, repo: workspaceId ? "/r" : "", title: id }) as Thread;

it("forgets failures the user has already seen", () => {
  const state = (unread: boolean) => summarizeLists({
    threads: byId<Thread>([{ ...thread("broken", "main", "failed"), unread }]),
    workspaces, projects, spaces, spaceId: "work", waiting: new Map(), listed: () => true,
  }).lists.projects.state;
  expect(state(false)).toBe("idle");
  expect(state(true)).toBe("failed");
});

it("splits chats between lists and keeps other spaces out", () => {
  const { lists, waiting } = summarizeLists({
    threads: byId<Thread>([thread("shared", "folder", "waiting_approval"), thread("one", "member"), thread("plain", "main", "running"), thread("free", ""), thread("other", "pet-main", "waiting_approval")]),
    workspaces, projects, spaces, spaceId: "work",
    waiting: new Map([["shared", "May I?"], ["other", "Hey"]]), listed: () => true,
  });
  expect(lists).toEqual({
    tasks: { count: 1, state: "needs" },
    projects: { count: 1, state: "working" },
    chats: { count: 1, state: "idle" },
  });
  expect(waiting).toEqual([{ id: "shared", workspaceId: "folder", list: "tasks", name: "EFA-1", question: "May I?" }]);
});

it("lights a project only by its own chats that are in the list", () => {
  const read = (listed: boolean, ...threads: Thread[]) => summarizeLists({
    threads: byId<Thread>(threads), workspaces, projects, spaces, spaceId: "work", waiting: new Map(), listed: () => listed,
  });
  const inTask = read(true, thread("one", "member", "running"));
  expect(inTask.projectStates.get("billing")).toBeUndefined();
  expect(inTask.lists.tasks.state).toBe("working");
  const answer = { ...thread("plain", "main"), unread: true };
  expect(read(true, answer).projectStates.get("billing")).toBe("unread");
  expect(read(false, answer).lists.projects.state).toBe("idle");
  expect(read(false, thread("plain", "main", "running")).projectStates.get("billing")).toBe("working");
});
