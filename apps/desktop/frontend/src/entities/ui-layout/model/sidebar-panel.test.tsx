// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { useRouterStore } from "../../../shared/router/hash-router";
import { closeProjectless } from "../../session/model/projectless";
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

it("keeps the sidebar and its panel when tasks open", () => {
  const { result } = renderHook(() => useSidebarPanel());
  go("tasks");
  expect(result.current).toEqual({ panel: "workspaces", open: true });
  act(openActivity);
  go("workspaces");
  expect(result.current).toEqual({ panel: "activity", open: true });
});

it("toggles between activity and the project list", () => {
  const { result } = renderHook(() => useSidebarPanel());
  act(toggleActivity);
  expect(result.current).toEqual({ panel: "activity", open: true });
  act(toggleActivity);
  expect(result.current).toEqual({ panel: "workspaces", open: true });
});

it("opens a hidden sidebar on activity", () => {
  const { result } = renderHook(() => useSidebarPanel());
  act(() => {
    selectSidebarPanel("activity");
    useWorkspaceStore.getState().setSidebarOpen(false);
  });
  act(toggleActivity);
  expect(result.current).toEqual({ panel: "activity", open: true });
});

it("closes a standalone conversation on Home even after opening it from the inbox", () => {
  const { result } = renderHook(() => useSidebarPanel());
  act(openActivity);
  act(() => {
    useRouterStore.getState().navigate({ screen: "inbox" });
    useRouterStore.getState().navigate({ screen: "projectless", threadId: "one" });
    useRouterStore.getState().navigate({ screen: "projectless", threadId: "two" });
  });
  const index = useRouterStore.getState().historyIndex;
  act(closeProjectless);
  expect(result.current).toEqual({ panel: "workspaces", open: true });
  expect(useRouterStore.getState().route).toEqual({ screen: "welcome" });
  expect(useRouterStore.getState().historyIndex).toBe(index);
  expect(localStorage.getItem("soviff.startupRoute")).toBe("#/welcome");
});

it("leaves other screens alone and keeps a manually collapsed sidebar closed", () => {
  const { result } = renderHook(() => useSidebarPanel());
  go("tasks");
  act(closeProjectless);
  expect(useRouterStore.getState().route.screen).toBe("tasks");
  act(() => {
    useWorkspaceStore.getState().setSidebarOpen(false);
    useRouterStore.getState().navigate({ screen: "projectless" });
    closeProjectless();
  });
  expect(useRouterStore.getState().route.screen).toBe("welcome");
  expect(result.current.open).toBe(false);
});
