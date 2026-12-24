import { describe, expect, it, vi } from "vitest";
import {
  commandRegistry,
  createCommandRegistry,
  formatShortcut,
  matchesShortcut,
  toWailsAccelerator,
  type CommandContext,
  type CommandDefinition,
} from "./index";

function makeContext(overrides: Partial<CommandContext> = {}): CommandContext {
  return {
    screen: "workspaces",
    activeRepo: "/repo/demo",
    hasSnapshot: true,
    hasDiff: true,
    hasReviewContext: true,
    sidebarOpen: true,
    dockOpen: true,
    paletteOpen: false,
    dialogOpen: false,
    light: false,
    ...overrides,
  };
}

describe("command registry", () => {
  it("only enables right sidebar commands in the visible workspace", () => {
    for (const id of ["toggle-dock", "panel-e", "panel-g", "panel-h", "open-review", "open-commit"]) {
      expect(commandRegistry.isEnabled(id, makeContext()), id).toBe(true);
      expect(commandRegistry.isEnabled(id, makeContext({ screen: "tasks" })), id).toBe(false);
    }
  });

  it("disables the sidebar toggle on full-width pages", () => {
    expect(commandRegistry.isEnabled("toggle-sidebar", makeContext())).toBe(true);
    expect(commandRegistry.isEnabled("toggle-sidebar", makeContext({ screen: "tasks" }))).toBe(false);
  });

  it("formats shortcuts per platform and converts to Wails accelerators", () => {
    expect(formatShortcut(["mod", "N"], "mac")).toBe("⌘N");
    expect(formatShortcut(["mod", "N"], "win")).toBe("Ctrl+N");
    expect(formatShortcut(["mod", "N"], "linux")).toBe("Ctrl+N");
    expect(formatShortcut(["shift", "mod", "D"], "mac")).toBe("⇧⌘D");
    expect(formatShortcut(["shift", "mod", "D"], "win")).toBe("Shift+Ctrl+D");

    expect(toWailsAccelerator(["mod", "N"])).toBe("CmdOrCtrl+N");
    expect(toWailsAccelerator(["shift", "mod", "D"])).toBe("Shift+CmdOrCtrl+D");
    expect(toWailsAccelerator(["mod", ","])).toBe("CmdOrCtrl+,");
  });

  it("matches keyboard events with exact modifier distinction", () => {
    const cmdD = { key: "d", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false };
    const shiftCmdD = { key: "D", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false };
    const ctrlD = { key: "d", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false };

    expect(matchesShortcut(["mod", "D"], cmdD, "mac")).toBe(true);
    expect(matchesShortcut(["mod", "D"], shiftCmdD, "mac")).toBe(false);
    expect(matchesShortcut(["shift", "mod", "D"], shiftCmdD, "mac")).toBe(true);
    expect(matchesShortcut(["mod", "D"], ctrlD, "linux")).toBe(true);
  });

  it("gates execution, palette listing, keyboard matching, and Wails menu items by enabled(state)", () => {
    const runDock = vi.fn();
    const runReview = vi.fn();
    const runTheme = vi.fn();

    const commands: CommandDefinition[] = [
      {
        id: "toggle-dock",
        title: "Toggle changes panel",
        group: "Actions",
        menu: "View",
        shortcut: ["mod", "D"],
        enabled: (ctx) => !ctx.dialogOpen && ctx.screen === "workspaces",
        run: runDock,
      },
      {
        id: "open-review",
        title: "Review all changes",
        group: "Actions",
        menu: "View",
        shortcut: ["shift", "mod", "D"],
        altShortcuts: [["mod", "2"]],
        enabled: (ctx) => !ctx.dialogOpen && Boolean(ctx.activeRepo),
        run: runReview,
      },
      {
        id: "toggle-theme",
        title: (ctx) => (ctx.light ? "Switch to dark theme" : "Switch to light theme"),
        group: "Actions",
        menu: "View",
        enabled: () => true,
        run: runTheme,
      },
    ];

    const registry = createCommandRegistry(commands);
    const agentCtx = makeContext({ screen: "workspaces", light: false });
    const reviewCtx = makeContext({ screen: "review", light: true });
    const noRepoCtx = makeContext({ screen: "welcome", activeRepo: "" });

    expect(registry.execute("toggle-dock", agentCtx)).toBe(true);
    expect(runDock).toHaveBeenCalledTimes(1);

    expect(registry.execute("toggle-dock", reviewCtx)).toBe(false);
    expect(runDock).toHaveBeenCalledTimes(1);

    expect(registry.getPaletteCommands(agentCtx).map((c) => c.id)).toEqual([
      "toggle-dock",
      "open-review",
      "toggle-theme",
    ]);
    expect(registry.getPaletteCommands(reviewCtx).map((c) => c.id)).toEqual([
      "open-review",
      "toggle-theme",
    ]);
    expect(registry.getPaletteCommands(reviewCtx)[1].title).toBe("Switch to dark theme");

    const menuItems = registry.getWailsMenuItems(noRepoCtx);
    expect(menuItems).toEqual([
      {
        id: "toggle-dock",
        title: "Toggle changes panel",
        menu: "View",
        accelerator: "CmdOrCtrl+D",
        enabled: false,
      },
      {
        id: "open-review",
        title: "Review all changes",
        menu: "View",
        accelerator: "Shift+CmdOrCtrl+D",
        enabled: false,
      },
      {
        id: "toggle-theme",
        title: "Switch to light theme",
        menu: "View",
        accelerator: undefined,
        enabled: true,
      },
    ]);

    const matchedAlt = registry.matchKeyEvent(
      { key: "2", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
      agentCtx,
      "mac",
    );
    expect(matchedAlt?.id).toBe("open-review");

    const matchedDisabled = registry.matchKeyEvent(
      { key: "d", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
      reviewCtx,
      "mac",
    );
    expect(matchedDisabled).toBeUndefined();
  });

  it("supports dynamic registration and cleanup", () => {
    const registry = createCommandRegistry();
    const dispose = registry.register({
      id: "custom",
      title: "Custom action",
      group: "Actions",
      enabled: () => true,
      run: () => {},
    });

    expect(registry.get("custom")).toBeDefined();
    dispose();
    expect(registry.get("custom")).toBeUndefined();
  });
});
