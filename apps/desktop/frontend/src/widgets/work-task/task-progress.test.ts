import { expect, it } from "vitest";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { orderTasks, taskProgress } from "./task-progress";

const member = (id: string, patch: Partial<Workspace> = {}) => ({ id, setupState: "ready", head: "a", ...patch }) as Workspace;
const row = (id: string, state: string, active: string) => ({ task: { id, addedAt: "2026-01-01" } as Project, state, active });

it("puts tasks that need the user first and the rest by activity", () => {
  const rows = [row("old", "idle", "2026-01-02"), row("works", "working", "2026-01-01"), row("new", "unread", "2026-01-05"), row("asks", "needs", "2026-01-01")];
  expect(orderTasks(rows).map((item) => item.task.id)).toEqual(["asks", "works", "new", "old"]);
});

it("explains what a task is waiting for", () => {
  const members = [member("a"), member("b")];
  const clean = { files: 0, commits: 0, pushed: false };
  const text = (state: string, status = { a: clean, b: clean }) => taskProgress(state, members, status).progress;
  expect(text("needs")).toBe("waiting for you");
  expect(text("working")).toBe("the agent is working");
  expect(text("idle")).toBe("no changes");
  expect(text("idle", { a: { ...clean, pushed: true }, b: clean })).toBe("pushed");
  expect(text("idle", { a: { files: 2, commits: 1, pushed: true }, b: { files: 3, commits: 0, pushed: false } })).toBe("uncommitted: 5 files");
  expect(text("idle", { a: { ...clean, commits: 2 }, b: { ...clean, commits: 1 } })).toBe("unpushed commits: 3");
  expect(taskProgress("working", [member("a", { setupState: "failed" })])).toEqual({ state: "needs", progress: "needs attention" });
  expect(taskProgress("idle", [member("a", { setupState: "creating" })]).progress).toBe("preparing");
});
