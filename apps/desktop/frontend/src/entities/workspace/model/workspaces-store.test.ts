import { expect, it } from "vitest";
import type { Event } from "../../session/model/generated";
import type { Project, Workspace } from "./generated-workspace";
import { reduceProjects, useProjectsStore } from "../../project/model/projects-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { reduceWorkspaces, useWorkspacesStore } from "./workspaces-store";

function event(type: string, data: unknown): Event {
  return { type, data, seq: 1, time: "" };
}

it("applies catalog events over the initial snapshot and removes workspace membership", () => {
  const p = { id: "p", sortOrder: 0, addedAt: "" } as Project;
  const w = { id: "w", projectId: "p", sortOrder: 0 } as Workspace;
  reduceProjects([event("project.updated", { ...p, displayName: "Project" })], [p]);
  reduceWorkspaces([event("workspace.created", w), event("workspace.updated", { ...w, status: "needs" })], []);
  expect(useProjectsStore.getState().byId.p.displayName).toBe("Project");
  expect(useWorkspacesStore.getState().idsByProject.p).toEqual(["w"]);
  expect(useWorkspacesStore.getState().byId.w.status).toBe("needs");
  reduceWorkspaces([event("workspace.removed", w)]);
  reduceProjects([event("project.removed", p)]);
  expect(useWorkspacesStore.getState().idsByProject).toEqual({});
  expect(useProjectsStore.getState().ids).toEqual([]);
});

it("opens the home screen instead of another project when the last workspace of a project is removed", async () => {
  const workspace = (id: string, projectId: string) => ({ id, projectId, path: "/" + id, sortOrder: 0 }) as Workspace;
  const [main, branch, other] = [workspace("main", "p"), workspace("branch", "p"), workspace("other", "q")];
  reduceWorkspaces([], [main, branch, other]);
  useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "branch" } });
  reduceWorkspaces([event("workspace.removed", branch)]);
  await Promise.resolve();
  expect(useRouterStore.getState().route).toMatchObject({ screen: "workspaces", workspaceId: "main" });
  reduceWorkspaces([event("workspace.removed", main)]);
  await Promise.resolve();
  expect(useRouterStore.getState().route).toEqual({ screen: "welcome" });
});
