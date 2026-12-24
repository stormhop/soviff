import { beforeEach, expect, it, vi } from "vitest";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { showRightPanel } from "../../entities/workspace/model/workspace-actions";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { openWorkspace } from "../sidebar/ui/WorkspaceMenu";
import { followHistoryProject, openHistory, setHistoryScope, useHistoryPanel } from "./history-panel";

vi.mock("../../entities/workspace/model/workspace-actions", () => ({ showRightPanel: vi.fn() }));
vi.mock("../sidebar/ui/WorkspaceMenu", () => ({ openWorkspace: vi.fn() }));

const workspace = (id: string, projectId: string, patch: Partial<Workspace> = {}) =>
  ({ id, projectId, isMain: true, lastActivityAt: "2026-12-01T00:00:00Z", ...patch }) as Workspace;

beforeEach(() => {
  vi.clearAllMocks();
  useHistoryPanel.setState({ scope: "project", query: "", project: undefined });
  useWorkspacesStore.setState({ byId: { atlas: workspace("atlas", "a"), beacon: workspace("beacon", "b") } });
});

it("shows another project's history beside the open workspace until you leave it", () => {
  useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "atlas" } });
  openHistory({ projectId: "b" });
  expect(openWorkspace).not.toHaveBeenCalled();
  expect(showRightPanel).toHaveBeenCalledWith("History");
  followHistoryProject("a");
  expect(useHistoryPanel.getState().scope).toBe("project:b");
  followHistoryProject("b");
  expect(useHistoryPanel.getState().scope).toBe("project");
});

it("opens the project's workspace first when no workspace is on screen", () => {
  useRouterStore.setState({ route: { screen: "tasks" } });
  openHistory({ projectId: "b" });
  expect(openWorkspace).toHaveBeenCalledWith("beacon");
  expect(useHistoryPanel.getState().scope).toBe("project");
});

it("searches every project and keeps that scope while you move between them", () => {
  useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "atlas" } });
  openHistory({ query: "retry" });
  expect(useHistoryPanel.getState()).toMatchObject({ scope: "all", query: "retry" });
  followHistoryProject("a");
  followHistoryProject("b");
  expect(useHistoryPanel.getState().scope).toBe("all");
});

it("does nothing without a workspace to show it in", () => {
  useRouterStore.setState({ route: { screen: "welcome" } });
  useWorkspacesStore.setState({ byId: { old: workspace("old", "a", { isArchived: true }) } });
  setHistoryScope("project");
  openHistory({ query: "retry" });
  expect(showRightPanel).not.toHaveBeenCalled();
  expect(useHistoryPanel.getState().query).toBe("");
});
