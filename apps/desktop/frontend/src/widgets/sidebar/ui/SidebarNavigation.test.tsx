// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { parseHash, useRouterStore } from "../../../shared/router/hash-router";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { SidebarNav } from "./SidebarNavigation";

function navigation(waiting = 0) {
  return (
    <TooltipProvider>
      <SidebarNav unread={2} waiting={waiting}>
        <div data-testid="catalog" />
      </SidebarNav>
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

  it("places search, tasks, and activity above the catalog and remaining tools at the bottom", () => {
    render(navigation());
    expect(screen.getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual([
      "Search", "Tasks", "Activity", "Agents", "Workspace board", "Agent dashboard", "Scratchpad", "Settings",
    ]);
    const catalog = screen.getByTestId("catalog");
    expect(catalog.previousElementSibling?.className).toBe("ws-quick");
    expect(catalog.nextElementSibling?.className).toBe("ws-tools");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(useRouterStore.getState().route).toMatchObject({ screen: "settings", settingsSection: "general" });
  });

  it("keeps the dashboard indicator separate from the unread activity count", () => {
    const { rerender } = render(navigation(1));
    const dashboard = screen.getByRole("button", { name: "Agent dashboard" });
    expect(dashboard.querySelector(".ws-nav-count")).toBeTruthy();
    rerender(navigation());
    expect(dashboard.querySelector(".ws-nav-count")).toBeNull();
    expect(screen.getByRole("button", { name: "Activity" }).querySelector(".ws-nav-count")?.textContent).toBe("2");
  });

  it("opens the workspace for a saved reviews link", () => {
    expect(parseHash("#screen=reviews&ws=w-1&view=checks")).toEqual({ screen: "workspaces", workspaceId: "w-1" });
  });
});
