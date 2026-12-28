import { beforeEach, expect, it, vi } from "vitest";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { api } from "../../shared/api/client";
import { ensureOwner } from "./open-session";

vi.mock("../../shared/api/client", () => ({ api: vi.fn() }));
vi.mock("../right-sidebar/tabs", () => ({ openSidebarTab: vi.fn() }));

const workspace = { id: "w1", projectId: "p1", path: "/repo", sortOrder: 0 };
let snapshot: object[];
let scanned: object[];

beforeEach(() => {
  snapshot = [workspace];
  scanned = [workspace];
  useProjectsStore.setState({ byId: { p1: { id: "p1" } } } as never);
  useWorkspacesStore.setState({ byId: {}, idsByProject: {} });
  vi.mocked(api).mockReset().mockImplementation(async (route, body) => {
    if (route === "workspaces/list")
      return (body as { action?: string }).action === "snapshot" ? snapshot : scanned;
    return true;
  });
});

const calls = () => vi.mocked(api).mock.calls.map(([route, body]) => [route, body]);

it("opens a chat of an available workspace without scanning every project", async () => {
  await ensureOwner("w1");
  expect(calls()).toEqual([["workspaces/list", { action: "snapshot", workspaceId: "w1" }]]);
  expect(useWorkspacesStore.getState().byId.w1).toMatchObject(workspace);
});

it("checks Git before refusing a workspace that was unavailable", async () => {
  snapshot = [{ ...workspace, prunable: true }];
  await ensureOwner("w1");
  expect(useWorkspacesStore.getState().byId.w1.prunable).toBeFalsy();
  scanned = snapshot;
  await expect(ensureOwner("w1")).rejects.toThrow("The original workspace is unavailable.");
});

it("restores an archived workspace and wakes a sleeping one", async () => {
  snapshot = [{ ...workspace, isArchived: true }];
  await ensureOwner("w1");
  expect(calls().map(([route]) => route)).toContain("workspace/restore");
  vi.mocked(api).mockClear();
  snapshot = scanned = [{ ...workspace, isSleeping: true }];
  await expect(ensureOwner("w1")).rejects.toThrow();
  expect(calls().map(([route]) => route)).toContain("workspace/wake");
});
