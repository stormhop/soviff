// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { SidebarToolbar } from "./SidebarNavigation";

const apiMock = vi.fn();

vi.mock("../../../shared/api/client", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

vi.mock("../../../app/platform", async () => {
  const actual = await vi.importActual<typeof import("../../../app/platform")>("../../../app/platform");
  return {
    ...actual,
    nativeWindow: false,
  };
});

function renderToolbar() {
  return render(
    <TooltipProvider>
      <SidebarToolbar reveal={() => {}} />
    </TooltipProvider>,
  );
}

function openHelpMenu() {
  const trigger = screen.getByRole("button", { name: "Help" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
}

describe("SidebarToolbar help menu", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({ restarted: true });
    useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "w-1" } });
    useProjectsStore.setState({ ids: ["p-1"], byId: {}, loaded: true });
    useSettingsStore.setState((state) => ({
      ...state,
      settings: {
        ...state.settings,
        onboarding: { step: 4, done: true, completed: [0, 1] },
      },
    }));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the six Orca help menu items and excludes omitted links", async () => {
    renderToolbar();
    openHelpMenu();

    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Keyboard shortcuts",
      "Milestones",
      "Initial setup",
      "GitHub",
      "Check for updates",
      "Restart Hunklo",
    ]);
  });

  it("opens keyboard shortcuts and milestones in settings", async () => {
    renderToolbar();
    openHelpMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Keyboard shortcuts" }));
    expect(useRouterStore.getState().route).toEqual({
      screen: "settings",
      settingsSection: "shortcuts",
      providerId: undefined,
    });

    openHelpMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Milestones" }));
    expect(useRouterStore.getState().route).toEqual({
      screen: "settings",
      settingsSection: "onboarding",
      providerId: undefined,
    });
  });

  it("reopens initial setup wizard from step 0", async () => {
    const updateSpy = vi
      .spyOn(useSettingsStore.getState(), "updateSettings")
      .mockResolvedValue(true);

    renderToolbar();
    openHelpMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Initial setup" }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({
        onboarding: { step: 0, done: false, completed: [0, 1] },
      });
    });
    expect(useRouterStore.getState().route).toEqual({ screen: "welcome" });
  });

  it("opens GitHub repository and releases URLs externally", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    renderToolbar();
    openHelpMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "GitHub" }));
    expect(openSpy).toHaveBeenCalledWith(
      "https://github.com/stormhop/hunklo",
      "_blank",
      "noopener,noreferrer",
    );

    openHelpMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Check for updates" }));
    expect(openSpy).toHaveBeenCalledWith(
      "https://github.com/stormhop/hunklo/releases",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("calls app/restart when clicking Restart Hunklo", async () => {
    renderToolbar();
    openHelpMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Restart Hunklo" }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith("app/restart", {});
    });
  });
});
