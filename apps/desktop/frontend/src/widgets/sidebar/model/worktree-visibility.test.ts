// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { api } from "../../../shared/api/client";
import { hideFromSoviff } from "./worktree-visibility";

const side = { id: "side", projectId: "p", path: "/w/side", sortOrder: 0 } as Workspace;
vi.mock("../../../shared/api/client", () => ({ api: vi.fn(async (route: string) => route === "project/worktrees" ? [side] : true) }));

it("hides a workspace and brings it back with its chats on undo", async () => {
  const loadRepoThreads = vi.fn(async () => {});
  useThreadsStore.setState({ loadRepoThreads });
  useProjectsStore.setState({ byId: { p: { id: "p", path: "/repo" } as Project } });
  await hideFromSoviff([side]);
  expect(api).toHaveBeenCalledWith("workspace/hide", { ids: ["side"] });
  expect(loadRepoThreads).toHaveBeenCalledWith(["/repo"]);
  loadRepoThreads.mockClear();
  useWorkspaceStore.getState().undoToasts.at(-1)!.onAction!();
  await vi.waitFor(() => expect(loadRepoThreads).toHaveBeenCalledWith(["/repo"]));
  expect(api).toHaveBeenCalledWith("project/worktrees", { action: "show", id: "p", worktreePaths: ["/w/side"] });
  expect(useWorkspacesStore.getState().byId.side.path).toBe("/w/side");
});
