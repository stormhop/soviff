// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { parseHash, useRouterStore } from "../../../shared/router/hash-router";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { SidebarNav } from "./SidebarNavigation";

function navigation(waiting = 0, reveal = vi.fn()) {
  return (
    <TooltipProvider>
      <SidebarNav unread={2} waiting={waiting} reveal={reveal} />
    </TooltipProvider>
  );
}

describe("Sidebar navigation", () => {
  beforeEach(() => {
    useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "w-1" } });
    useSettingsStore.setState((state) => ({
      settings: { ...state.settings, agentDashboard: true },
    }));
  });

  afterEach(cleanup);

  it("places activity next to settings and keeps workspace reveal on Projects", () => {
    const reveal = vi.fn();
    render(navigation(0, reveal));
    expect(screen.getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual([
      "Projects", "Search", "Agents", "Tasks", "Workspace board", "Agent dashboard", "Activity", "Settings",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(reveal).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(useRouterStore.getState().route).toMatchObject({ screen: "settings", settingsSection: "general" });
  });

  it("keeps the dashboard indicator separate from the unread activity count", () => {
    const { rerender } = render(navigation(1));
    const dashboard = screen.getByRole("button", { name: "Agent dashboard" });
    expect(dashboard.querySelector(".ws-nav-count")).toBeTruthy();
    rerender(navigation());
    expect(dashboard.querySelector(".ws-nav-count")).toBeNull();
    expect(screen.getByRole("button", { name: "Activity" }).textContent).toBe("2");
  });

  it("opens the workspace for a saved reviews link", () => {
    expect(parseHash("#screen=reviews&ws=w-1&view=checks")).toEqual({ screen: "workspaces", workspaceId: "w-1" });
  });
});
