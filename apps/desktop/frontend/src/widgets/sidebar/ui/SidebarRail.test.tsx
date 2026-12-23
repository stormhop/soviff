// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRouterStore } from "../../../shared/router/hash-router";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { SidebarRail } from "./SidebarRail";

function rail(open: boolean, select = vi.fn()) {
  return (
    <TooltipProvider>
      <SidebarRail unread={2} waiting={1} panel="chats" open={open} select={select}>
        <div data-testid="panel" />
      </SidebarRail>
    </TooltipProvider>
  );
}

describe("Sidebar panels", () => {
  beforeEach(() => {
    useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "w-1" } });
  });
  afterEach(cleanup);

  it("lists panels before pages and marks the open panel", () => {
    const select = vi.fn();
    render(rail(true, select));
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Search", "Projects", "Chats", "Activity", "Tasks", "Agents", "Skills", "Workspace board", "Settings",
    ]);
    expect(screen.getByRole("button", { name: "Chats" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(select).toHaveBeenCalledWith("workspaces");
    expect(screen.getByRole("img", { name: "Unread: 2" })).toBeTruthy();
  });

  it("keeps the strip when the panel is hidden", () => {
    render(rail(false));
    expect(screen.queryByTestId("panel")).toBeNull();
    expect(screen.getByRole("button", { name: "Chats" }).getAttribute("aria-pressed")).toBe("false");
  });
});
