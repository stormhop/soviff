import { osPlatform } from "../../app/platform";
import { useReviewStore } from "../../entities/diff/model/review-store";
import { resolveLightTheme, useSettingsStore } from "../../entities/settings/model/settings-store";
import {
  attachCurrentDiffToComposer,
  openCommitPanel,
  openSettingsScreen,
  openWelcomeScreen,
  refreshCurrentWorkspace,
  showChangesScreen,
  startNewThread,
} from "../../entities/workspace/model/workspace-actions";
import { useWorkspaceStore } from "../../entities/workspace/model/workspace-store";
import { useRouterStore } from "../router/hash-router";
import { createCommandRegistry } from "./registry";
import type { CommandContext, CommandDefinition } from "./types";

export function readCommandContext(): CommandContext {
  const route = useRouterStore.getState().route;
  const ws = useWorkspaceStore.getState();
  const rev = useReviewStore.getState();
  const settingsState = useSettingsStore.getState();
  const light = resolveLightTheme(settingsState.settings.themeMode, settingsState.systemLight);
  const dialogOpen =
    typeof document !== "undefined" &&
    Boolean(document.querySelector('[role="dialog"]:not(.palette), dialog[open]'));
  return {
    screen: route.screen,
    activeRepo: ws.activeRepo,
    hasSnapshot: Boolean(rev.snapshot),
    hasDiff: Boolean(rev.diff),
    hasReviewContext: Boolean(rev.snapshot && rev.diff && rev.selected),
    sidebarOpen: ws.sidebarOpen,
    dockOpen: ws.dockOpen,
    paletteOpen: ws.paletteOpen,
    dialogOpen,
    light,
  };
}

export const APP_COMMANDS: CommandDefinition[] = [
  {
    id: "command-palette",
    title: "Command palette",
    group: "View",
    menu: "View",
    icon: "search",
    shortcut: ["mod", "K"],
    showInPalette: false,
    enabled: () => true,
    run: () => useWorkspaceStore.getState().togglePalette(),
  },
  {
    id: "new-thread",
    title: "New thread",
    group: "Actions",
    menu: "File",
    icon: "compose",
    shortcut: ["mod", "N"],
    enabled: (ctx) => !ctx.dialogOpen,
    run: () => startNewThread(),
  },
  {
    id: "open-project",
    title: "Open project…",
    group: "Actions",
    menu: "File",
    icon: "folder",
    shortcut: ["mod", "O"],
    enabled: (ctx) => !ctx.dialogOpen,
    run: () => openWelcomeScreen(),
  },
  {
    id: "toggle-sidebar",
    title: "Toggle sidebar",
    group: "Actions",
    menu: "View",
    icon: "panelLeft",
    shortcut: ["mod", "B"],
    enabled: (ctx) => !ctx.dialogOpen,
    run: () => useWorkspaceStore.getState().toggleSidebar(),
  },
  {
    id: "toggle-dock",
    title: "Toggle session panel",
    group: "Actions",
    menu: "View",
    icon: "panelRight",
    shortcut: ["mod", "D"],
    enabled: (ctx) => !ctx.dialogOpen && ctx.screen === "agent",
    run: () => useWorkspaceStore.getState().toggleDock(),
  },
  {
    id: "open-agent",
    title: "Agent workspace",
    group: "Navigation",
    icon: "compose",
    shortcut: ["mod", "1"],
    showInPalette: false,
    enabled: (ctx) => !ctx.dialogOpen && Boolean(ctx.activeRepo),
    run: () => useRouterStore.getState().navigate({ screen: "agent" }),
  },
  {
    id: "open-review",
    title: "Review all changes",
    group: "Actions",
    menu: "View",
    icon: "diff",
    shortcut: ["shift", "mod", "D"],
    altShortcuts: [["mod", "2"]],
    enabled: (ctx) => !ctx.dialogOpen && Boolean(ctx.activeRepo),
    run: () => showChangesScreen(),
  },
  {
    id: "open-commit",
    title: "Commit staged changes…",
    group: "Actions",
    menu: "Git",
    icon: "commit",
    enabled: (ctx) => !ctx.dialogOpen && Boolean(ctx.activeRepo),
    run: () => openCommitPanel(),
  },
  {
    id: "attach-diff",
    title: "Attach current diff to composer",
    group: "Review",
    icon: "diff",
    showInPalette: false,
    enabled: (ctx) => !ctx.dialogOpen && ctx.hasReviewContext,
    run: () => attachCurrentDiffToComposer({ navigateToAgent: true }),
  },
  {
    id: "refresh",
    title: "Refresh",
    group: "View",
    menu: "View",
    icon: "refresh",
    shortcut: ["mod", "R"],
    showInPalette: false,
    enabled: (ctx) => !ctx.dialogOpen && Boolean(ctx.activeRepo),
    run: () => refreshCurrentWorkspace(),
  },
  {
    id: "toggle-theme",
    title: (ctx) => `Switch to ${ctx.light ? "dark" : "light"} theme`,
    group: "Actions",
    menu: "View",
    icon: (ctx) => (ctx.light ? "moon" : "sun"),
    enabled: () => true,
    run: () => useSettingsStore.getState().toggleTheme(),
  },
  {
    id: "open-settings",
    title: "Settings & Providers",
    group: "Actions",
    menu: "File",
    icon: "settings",
    shortcut: ["mod", ","],
    enabled: (ctx) => !ctx.dialogOpen,
    run: () => openSettingsScreen("providers"),
  },
];

export const commandRegistry = createCommandRegistry(APP_COMMANDS);

export function runCommand(id: string): boolean {
  return commandRegistry.execute(id, readCommandContext());
}

export function getCommandShortcut(id: string): string[] | undefined {
  return commandRegistry.get(id)?.shortcut;
}

export function getCommandShortcutAttr(id: string): string | undefined {
  return commandRegistry.get(id)?.shortcut?.join(",");
}

export function handleGlobalCommandKey(event: KeyboardEvent): boolean {
  const ctx = readCommandContext();
  if (ctx.paletteOpen) {
    const paletteCmd = commandRegistry.get("command-palette");
    if (paletteCmd && commandRegistry.matchKeyEvent(event, ctx, osPlatform)?.id === "command-palette") {
      event.preventDefault();
      void paletteCmd.run(ctx);
      return true;
    }
    return false;
  }
  const matched = commandRegistry.matchKeyEvent(event, ctx, osPlatform);
  if (!matched) return false;
  event.preventDefault();
  void matched.run(ctx);
  return true;
}
