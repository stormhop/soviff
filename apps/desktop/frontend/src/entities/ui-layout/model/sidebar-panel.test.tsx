// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { useRouterStore } from "../../../shared/router/hash-router";
import { closeProjectless } from "../../session/model/projectless";
import { openActivity, toggleActivity } from "./sidebar-panel";
import { useWorkspaceStore } from "./ui-layout-store";

const go = (screen: "workspaces" | "tasks") =>
  act(() => useRouterStore.getState().navigate({ screen }));

function closeInbox() {
  return new Promise<void>(resolve => {
    window.addEventListener("hashchange", () => {
      useRouterStore.getState().syncFromLocation();
      resolve();
    }, { once: true });
    toggleActivity();
  });
}

beforeEach(() => {
  go("workspaces");
  useWorkspaceStore.getState().setSidebarOpen(true);
});

it("opens the inbox page from tasks and returns to the original screen", async () => {
  go("tasks");
  openActivity();
  expect(useRouterStore.getState().route).toEqual({ screen: "inbox" });
  expect(useWorkspaceStore.getState().sidebarOpen).toBe(true);
  await closeInbox();
  expect(useRouterStore.getState().route).toEqual({ screen: "tasks" });
});

it("does not create duplicate history entries when opening the inbox twice", () => {
  openActivity();
  const index = useRouterStore.getState().historyIndex;
  openActivity();
  expect(useRouterStore.getState().historyIndex).toBe(index);
  expect(useRouterStore.getState().route.screen).toBe("inbox");
});

it("preserves a manually hidden sidebar across activity navigation", async () => {
  useWorkspaceStore.getState().setSidebarOpen(false);
  toggleActivity();
  expect(useRouterStore.getState().route.screen).toBe("inbox");
  expect(useWorkspaceStore.getState().sidebarOpen).toBe(false);
  await closeInbox();
  expect(useRouterStore.getState().route.screen).toBe("workspaces");
  expect(useWorkspaceStore.getState().sidebarOpen).toBe(false);
});

it("closes a standalone conversation on Home even after opening it from the inbox", () => {
  act(openActivity);
  act(() => {
    useRouterStore.getState().navigate({ screen: "inbox" });
    useRouterStore.getState().navigate({ screen: "projectless", threadId: "one" });
    useRouterStore.getState().navigate({ screen: "projectless", threadId: "two" });
  });
  const index = useRouterStore.getState().historyIndex;
  act(closeProjectless);
  expect(useWorkspaceStore.getState().sidebarOpen).toBe(true);
  expect(useRouterStore.getState().route).toEqual({ screen: "welcome" });
  expect(useRouterStore.getState().historyIndex).toBe(index);
  expect(localStorage.getItem("soviff.startupRoute")).toBe("#/welcome");
});

it("leaves other screens alone and keeps a manually collapsed sidebar closed", () => {
  go("tasks");
  act(closeProjectless);
  expect(useRouterStore.getState().route.screen).toBe("tasks");
  act(() => {
    useWorkspaceStore.getState().setSidebarOpen(false);
    useRouterStore.getState().navigate({ screen: "projectless" });
    closeProjectless();
  });
  expect(useRouterStore.getState().route.screen).toBe("welcome");
  expect(useWorkspaceStore.getState().sidebarOpen).toBe(false);
});
