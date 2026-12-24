// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { SidebarRail } from "./SidebarRail";

const showProjects = vi.fn();
const toggleActivity = vi.fn();

function rail(open: boolean) {
  return (
    <TooltipProvider>
      <SidebarRail unread={2} waiting={1} panel="workspaces" open={open} showProjects={showProjects} toggleActivity={toggleActivity}>
        <div data-testid="panel" />
      </SidebarRail>
    </TooltipProvider>
  );
}

const button = (name: string) => screen.getByRole("button", { name });

describe("Sidebar rail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWorkspaceStore.setState({ sidebarOpen: true });
    useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "w-1" } });
  });
  afterEach(cleanup);

  it("keeps activity next to settings and marks the open panel", () => {
    render(rail(true));
    expect(screen.getAllByRole("button").map((item) => item.getAttribute("aria-label"))).toEqual([
      "Projects", "Tasks", "Activity", "Settings",
    ]);
    expect(button("Projects").getAttribute("aria-pressed")).toBe("true");
    expect(button("Activity").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button("Projects"));
    expect(showProjects).toHaveBeenCalledOnce();
    fireEvent.click(button("Activity"));
    expect(toggleActivity).toHaveBeenCalledOnce();
    expect(screen.getByRole("img", { name: "1 needs you · Unread: 2" })).toBeTruthy();
  });

  it("does not move search into the strip on full-width pages", () => {
    useRouterStore.setState({ route: { screen: "tasks" } });
    render(rail(false));
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
  });

  it("keeps the strip and offers search when the project list is hidden", () => {
    useWorkspaceStore.setState({ sidebarOpen: false });
    render(rail(false));
    expect(screen.getAllByRole("button").map((item) => item.getAttribute("aria-label"))).toEqual([
      "Projects", "Tasks", "Search", "Activity", "Settings",
    ]);
    expect(screen.queryByTestId("panel")).toBeNull();
    expect(button("Projects").getAttribute("aria-pressed")).toBe("false");
  });
});
