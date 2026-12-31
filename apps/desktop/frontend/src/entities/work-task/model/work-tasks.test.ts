import { beforeEach, describe, expect, it } from "vitest";
import { reduceProjects, useProjectsStore } from "../../project/model/projects-store";
import type { Project, Workspace } from "../../workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../workspace/model/workspaces-store";
import { isTaskFolder, localCheckoutState, memberState, taskFolder, taskMembers, taskOf } from "./work-tasks";

const project = (id: string, patch: Partial<Project> = {}) => ({ id, displayName: id, sortOrder: 0, addedAt: "2026-01-01", ...patch }) as Project;
const workspace = (id: string, patch: Partial<Workspace> = {}) =>
  ({ id, projectId: "billing", createdAt: "2026-01-01", setupState: "ready", head: "a", ...patch }) as Workspace;

beforeEach(() => {
  reduceProjects([], [project("billing"), project("task", { task: { branch: "feature/x" } })]);
  useWorkspacesStore.setState({ byId: {
    folder: workspace("folder", { projectId: "task", isMain: true }),
    second: workspace("second", { taskId: "task", createdAt: "2026-01-02" }),
    first: workspace("first", { taskId: "task" }),
    gone: workspace("gone", { taskId: "deleted" }),
  } });
});

describe("tasks", () => {
  it("stay out of the project list", () => {
    expect(useProjectsStore.getState().ids).toEqual(["billing"]);
    expect(useProjectsStore.getState().byId.task).toBeDefined();
  });
  it("own their folder and repositories", () => {
    const { folder, first, gone } = useWorkspacesStore.getState().byId;
    expect(taskMembers("task").map((item) => item.id)).toEqual(["first", "second"]);
    expect(taskFolder("task")?.id).toBe("folder");
    expect(isTaskFolder(folder)).toBe(true);
    expect(isTaskFolder(first)).toBe(false);
    expect(taskOf(first)?.id).toBe("task");
    expect(taskOf(gone)).toBeUndefined();
  });
});

it("describes repository preparation", () => {
  expect(memberState(workspace("a", { setupState: "creating" }))).toBe("creating");
  expect(memberState(workspace("a", { setupState: "setup" }))).toBe("creating");
  expect(memberState(workspace("a", { setupState: "setup", taskReady: true }))).toBe("ready");
  expect(memberState(workspace("a", { setupState: "needs-trust" }))).toBe("waiting");
  expect(memberState(workspace("a", { setupState: "failed" }))).toBe("failed");
  expect(memberState(workspace("a", { pathUnavailable: true }))).toBe("missing");
});

it("marks a stale commit in the main folder", () => {
  const local = { workspaceId: "a", branch: "x", commit: "one", previousHead: "zero" };
  expect(localCheckoutState(workspace("a", { head: "one" }), project("p", { localCheckout: local }))?.stale).toBe(false);
  expect(localCheckoutState(workspace("a", { head: "two" }), project("p", { localCheckout: local }))?.stale).toBe(true);
  expect(localCheckoutState(workspace("b"), project("p", { localCheckout: local }))).toBeUndefined();
});
