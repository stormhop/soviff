// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { ShellTitlebar } from "../../app-shell/ui/ShellChrome";
import { SidebarFooter, SidebarNav } from "./SidebarNav";

const toggleActivity = vi.fn();
const titlebar = () => render(<TooltipProvider><ShellTitlebar /></TooltipProvider>);
const nav = (unread: number, waiting: number) =>
  render(<SidebarNav unread={unread} waiting={waiting} activityOpen={false} toggleActivity={toggleActivity} />);
const labels = () => screen.getAllByRole("button").map((item) => item.getAttribute("aria-label"));

describe("Sidebar navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWorkspaceStore.setState({ sidebarOpen: true });
    useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "w-1" } });
  });
  afterEach(cleanup);

  it("shows the same title bar on workspaces and tasks", () => {
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar", "Go back", "Go forward"]);
    cleanup();
    useRouterStore.setState({ route: { screen: "tasks" } });
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar", "Go back", "Go forward"]);
  });

  it("keeps a way back from tasks when the sidebar is hidden", () => {
    useWorkspaceStore.setState({ sidebarOpen: false });
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar"]);
    cleanup();
    useRouterStore.setState({ route: { screen: "tasks" } });
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar", "Go back", "Go forward"]);
  });

  it("opens tasks and marks the current page", () => {
    nav(0, 0);
    const tasks = screen.getByRole("button", { name: "Tasks" });
    expect(tasks.getAttribute("aria-current")).toBeNull();
    fireEvent.click(tasks);
    expect(useRouterStore.getState().route.screen).toBe("tasks");
    expect(tasks.getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("counts chats that wait for an answer before unread events", () => {
    nav(2, 1);
    expect(screen.getByRole("img", { name: "1 needs you · Unread: 2" }).textContent).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "Activity inbox" }));
    expect(toggleActivity).toHaveBeenCalledOnce();
    cleanup();
    nav(120, 0);
    expect(screen.getByRole("img", { name: "Unread: 120" }).textContent).toBe("99+");
  });

  it("labels settings at the bottom of the sidebar", () => {
    render(<SidebarFooter />);
    expect(screen.getByRole("button", { name: "Settings" }).textContent).toContain("Settings");
  });
});
