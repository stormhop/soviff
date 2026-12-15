import { describe, expect, it } from "vitest";
import { selectRecentThreads } from "./RecentChats";
import type { Thread } from "../../../entities/session/model/types";
import type { Workspace, Project } from "../../../entities/workspace/model/generated-workspace";

const project = { id: "p", displayName: "Project" } as Project;
const workspace = (id: string, overrides: Partial<Workspace> = {}) =>
  ({ id, projectId: "p", isArchived: false, ...overrides }) as Workspace;
const thread = (id: string, updatedAt: string, workspaceId = "w", overrides: Partial<Thread> = {}) =>
  ({
    id,
    workspaceId,
    updatedAt,
    status: "completed",
    ...overrides,
  }) as Thread;

describe("selectRecentThreads", () => {
  const workspaces = {
    w: workspace("w"),
    archived: workspace("archived", { isArchived: true }),
    prunable: workspace("prunable", { prunable: true }),
  };
  const projects = { p: project, q: { ...project, id: "q", displayName: "Other" } as Project };

  it("returns up to four newest available chats and skips idle, archived, empty, and unavailable entries", () => {
    const rows = [
      thread("old", "2026-01-01"),
      thread("newest", "2026-01-06"),
      thread("new", "2026-01-05"),
      thread("fourth", "2026-01-04"),
      thread("third", "2026-01-03"),
      thread("idle", "2026-01-09", "w", { status: "idle" }),
      thread("closed", "2026-01-10", "w", { archived: true }),
      thread("outcome", "2026-01-11", "w", { outcome: "merged" }),
      thread("archived-workspace", "2026-01-12", "archived"),
      thread("prunable-workspace", "2026-01-13", "prunable"),
    ];
    expect(selectRecentThreads(rows, workspaces, projects).map((row) => row.id)).toEqual([
      "newest",
      "new",
      "fourth",
      "third",
    ]);
  });

  it("excludes the current conversation and still includes threads without loaded items", () => {
    const rows = [thread("one", "2026-01-02"), thread("two", "2026-01-01")];
    expect(selectRecentThreads(rows, workspaces, projects, "one").map((row) => row.id)).toEqual(["two"]);
  });

  it("filters by project before limiting the list", () => {
    const other = workspace("other", { projectId: "q" });
    const rows = [
      thread("a", "2026-01-06", "other"),
      thread("b", "2026-01-05"),
      thread("c", "2026-01-04", "other"),
    ];
    expect(
      selectRecentThreads(rows, { ...workspaces, other }, projects, undefined, "p").map((row) => row.id),
    ).toEqual(["b"]);
  });
});
