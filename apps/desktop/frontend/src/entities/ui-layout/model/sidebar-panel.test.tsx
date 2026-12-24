// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { useRouterStore } from "../../../shared/router/hash-router";
import { openActivity, selectSidebarPanel, toggleActivity, useSidebarPanel } from "./sidebar-panel";
import { useWorkspaceStore } from "./ui-layout-store";

const go = (screen: "workspaces" | "tasks") =>
  act(() => useRouterStore.getState().navigate({ screen }));

beforeEach(() => {
  go("workspaces");
  act(() => {
    selectSidebarPanel("workspaces");
    useWorkspaceStore.getState().setSidebarOpen(true);
  });
});

it("hides the project list on pages and restores it afterwards", () => {
  const { result } = renderHook(() => useSidebarPanel());
  expect(result.current).toEqual({ page: false, panel: "workspaces", open: true });
  go("tasks");
  expect(result.current.open).toBe(false);
  go("workspaces");
  expect(result.current).toEqual({ page: false, panel: "workspaces", open: true });
});

it("keeps a page full width when activity was open beside a workspace", () => {
  const { result } = renderHook(() => useSidebarPanel());
  act(openActivity);
  expect(result.current).toEqual({ page: false, panel: "activity", open: true });
  go("tasks");
  expect(result.current.open).toBe(false);
});

it("toggles activity over a page and closes it on navigation", () => {
  const { result } = renderHook(() => useSidebarPanel());
  go("tasks");
  act(toggleActivity);
  expect(result.current).toEqual({ page: true, panel: "activity", open: true });
  act(toggleActivity);
  expect(result.current.open).toBe(false);
  act(toggleActivity);
  go("workspaces");
  go("tasks");
  expect(result.current.open).toBe(false);
  go("workspaces");
  expect(result.current.panel).toBe("workspaces");
});
