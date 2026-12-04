import { expect, it } from "vitest";
import type { Event } from "../../session/model/generated";
import type { Project, Workspace } from "./generated-workspace";
import { reduceProjects, useProjectsStore } from "../../project/model/projects-store";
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
