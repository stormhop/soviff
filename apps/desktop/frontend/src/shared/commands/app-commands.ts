import { openProjectless } from "../../entities/session/model/projectless";
import { msg } from "../i18n/use-translate";
import { showAdmission } from "../../pages/onboarding/admission";
import { requestFocus } from "./ui-actions";
import { workspaceViewCommands } from "./workspace-views";
import {
  toggleNavigationPalette,
  useNavigationPalette,
} from "./navigation-palette";
import { showRightPanel } from "../../entities/workspace/model/workspace-actions";
import { tabCommands } from "./tab-commands";
import { openNewWorkspace } from "./new-workspace";
import { osPlatform } from "../../app/platform";
import { useReviewStore } from "../../entities/diff/model/review-store";
import {
  resolveLightTheme,
  useSettingsStore,
} from "../../entities/settings/model/settings-store";
import {
  attachCurrentDiffToComposer,
  openCommitPanel,
  openSettingsScreen,
  refreshCurrentWorkspace,
  showChangesScreen,
  startNewThread,
} from "../../entities/workspace/model/workspace-actions";
import { nextSpace, selectSpace } from "../../entities/space/model/spaces";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../router/hash-router";
import { createCommandRegistry } from "./registry";
import type { CommandContext, CommandDefinition, CommandPlatform } from "./types";

function settingsDialogActive() {
  return typeof document !== "undefined" && !document.querySelector(
    '[role="dialog"]:not(.settings-dialog), [role="alertdialog"], [role="menu"], [role="listbox"]:not(.settings-results, .workspace-landing *), dialog[open]',
  );
}

export function readCommandContext(): CommandContext {
  const route = useRouterStore.getState().route;
  const ws = useWorkspaceStore.getState();
  const rev = useReviewStore.getState();
  const settingsState = useSettingsStore.getState();
  const light = resolveLightTheme(
    settingsState.settings.themeMode,
    settingsState.systemLight,
  );
  const dialogOpen =
    typeof document !== "undefined" &&
    Boolean(
      document.querySelector(
        '[role="dialog"]:not(.palette), [role="alertdialog"], [role="menu"], dialog[open]',
      ),
    );
  return {
    screen: route.screen,
    activeRepo: route.screen === "projectless" ? "" : ws.activeRepo,
    hasSnapshot: route.screen !== "projectless" && Boolean(rev.snapshot),
    hasDiff: route.screen !== "projectless" && Boolean(rev.diff),
    hasReviewContext: route.screen !== "projectless" && Boolean(rev.snapshot && rev.diff && rev.selected),
    sidebarOpen: ws.sidebarOpen,
    dockOpen: ws.dockOpen,
    paletteOpen: ws.paletteOpen,
    dialogOpen,
    light,
  };
}

function canUseRightSidebar(ctx: CommandContext) {
  return ctx.screen === "workspaces" && !ctx.dialogOpen;
}

function canUseDock(ctx: CommandContext) {
  return canUseRightSidebar(ctx) || (ctx.screen === "welcome" && !ctx.dialogOpen &&
    typeof document !== "undefined" && !!document.querySelector("[data-welcome-workspace]"));
}

export function spaceCommands(platform: CommandPlatform) {
  return Array.from({ length: 9 }, (_, index): CommandDefinition => ({
    id: "switch-space-" + (index + 1),
    title: () => msg("Switch to space {{index}}", { index: index + 1 }),
    group: "Navigation",
    showInPalette: false,
    shortcut: platform === "mac" ? ["ctrl", String(index + 1)] : ["alt", String(index + 1)],
    enabled: (ctx) => {
      if (ctx.dialogOpen || index >= useSettingsStore.getState().settings.spaces.length) return false;
      const target = typeof document === "undefined" ? null : document.activeElement;
      const typing = target?.closest("input, textarea, select, [contenteditable=true], [role=textbox], .monaco-editor, .xterm");
      return !typing;
    },
    run: () => {
      const space = useSettingsStore.getState().settings.spaces[index];
      if (space) selectSpace(space.id);
    },
  }));
}

const APP_COMMANDS: CommandDefinition[] = [
  ...tabCommands,
  ...workspaceViewCommands,
  ...[
    ["Explorer", "E"],
    ["Source Control", "G"],
    ["History", "H"],
  ].map(([title, key]): CommandDefinition => ({
    id: "panel-" + key.toLowerCase(),
    title,
    group: "View",
    shortcut: ["mod", "shift", key],
    enabled: canUseDock,
    run: () => showRightPanel(title),
  })),
  {
    id: "command-palette",
    title: "Command palette",
    group: "View",
    menu: "View",
    icon: "search",
    shortcut: ["mod", "K"],
    showInPalette: false,
    enabled: () => true,
    run: () => {
      useNavigationPalette.setState({ mode: null });
      useWorkspaceStore.getState().togglePalette();
    },
  },
  {
    id: "new-workspace",
    title: "Create Worktree",
    group: "Actions",
    menu: "File",
    icon: "compose",
    shortcut: ["mod", "shift", "N"],
    enabled: (ctx) => !ctx.dialogOpen,
    run: () => openNewWorkspace(),
  },
  {
    id: "new-thread",
    title: "New chat",
    group: "Actions",
    menu: "File",
    icon: "compose",
    shortcut: ["mod", "N"],
    enabled: (ctx) => !ctx.dialogOpen,
    run: (ctx) => {
      if (ctx.screen === "projectless") return openProjectless();
      if (document.querySelector("[data-workspace-layout]"))
        window.dispatchEvent(
          new CustomEvent("workspace-tab-command", { detail: "new-chat" }),
        );
      else return startNewThread();
    },
  },
  {
    id: "voice-input",
    title: "Voice input",
    group: "Actions",
    shortcut: ["mod", "E"],
    enabled: (ctx) => !ctx.dialogOpen && !!document.querySelector("[data-voice-input]"),
    run: () => void window.dispatchEvent(new Event("soviff-voice-input")),
  },
  ...([
    ["previous-workspace", "Select previous workspace", "ArrowUp", -1],
    ["next-workspace", "Select next workspace", "ArrowDown", 1],
  ] as const).map(([id, title, key, step]): CommandDefinition => ({
    id,
    title,
    group: "Navigation",
    shortcut: ["mod", "shift", key],
    enabled: (ctx) =>
      ctx.sidebarOpen && !ctx.dialogOpen &&
      (ctx.screen === "welcome" || ctx.screen === "workspaces") &&
      Boolean(document.querySelector(".ws-sidebar :is([data-card], .ws-project-title)")),
    run: () => {
      window.dispatchEvent(new CustomEvent("workspace-sidebar-step", { detail: step }));
    },
  })),
  {
    id: "next-space",
    title: "Switch to next space",
    group: "Navigation",
    shortcut: ["mod", "shift", "S"],
    enabled: (ctx) => !ctx.dialogOpen && useSettingsStore.getState().settings.spaces.length > 0,
    run: nextSpace,
  },
  ...spaceCommands(osPlatform),
  {
    id: "open-project",
    title: "Open project…",
    group: "Actions",
    menu: "File",
    icon: "folder",
    shortcut: ["mod", "O"],
    enabled: (ctx) => !ctx.dialogOpen,
    run: () => showAdmission("existing"),
  },
  {
    id: "jump-palette",
    title: "Jump to…",
    group: "Navigation",
    icon: "search",
    shortcut: ["mod", "J"],
    enabled: (ctx) =>
      !ctx.dialogOpen ||
      ctx.paletteOpen ||
      !!useNavigationPalette.getState().mode,
    run: () => toggleNavigationPalette("jump"),
  },
  {
    id: "quick-open",
    title: "Go to file…",
    group: "Navigation",
    shortcut: ["mod", "P"],
    enabled: (ctx) =>
      ctx.screen === "workspaces" &&
      Boolean(document.querySelector("[data-workspace-layout]")) &&
      (!ctx.dialogOpen ||
        ctx.paletteOpen ||
        !!useNavigationPalette.getState().mode),
    run: () => toggleNavigationPalette("quick"),
  },
  ...Array.from({ length: 6 }, (_, i): CommandDefinition => ({
    id: "jump-" + (i + 1),
    title: () => msg("Jump to recent session {{index}}", { index: i + 1 }),
    group: "Navigation",
    showInPalette: false,
    shortcut: ["mod", String(i + 1)],
    enabled: (ctx) =>
      !ctx.dialogOpen || useNavigationPalette.getState().mode === "jump",
    run: () => {
      window.dispatchEvent(new CustomEvent("jump-digit", { detail: i + 1 }));
    },
  })),
  ...[
    ["terminal", "New Terminal Tab"],
    ["markdown", "New Markdown File"],
    ["split-down", "Split Chat Down"],
    ["changes", "View All Changes"],
  ].map(([id, title]): CommandDefinition => ({
    id: "workspace-" + id,
    title,
    group: "Actions",
    enabled: (ctx) =>
      ctx.screen === "workspaces" &&
      !ctx.dialogOpen &&
      Boolean(document.querySelector("[data-workspace-layout]")),
    run: () => {
      window.dispatchEvent(
        new CustomEvent("workspace-tab-command", { detail: id }),
      );
    },
  })),
  {
    id: "add-quick-command",
    title: "Add Quick Command",
    group: "Actions",
    enabled: (ctx) => !ctx.dialogOpen,
    run: () =>
      useRouterStore.getState().navigate({
        screen: "settings",
        settingsSection: "quick-commands",
        target: "add-command",
      }),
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
    title: "Toggle right sidebar",
    group: "Actions",
    menu: "View",
    icon: "panelRight",
    shortcut: ["mod", "alt", "B"],
    enabled: canUseDock,
    run: () => useWorkspaceStore.getState().toggleDock(),
  },
  {
    id: "open-agent",
    title: "Agent workspace",
    group: "Navigation",
    icon: "compose",

    showInPalette: false,
    enabled: (ctx) => !ctx.dialogOpen && Boolean(ctx.activeRepo),
    run: () => useRouterStore.getState().navigate({ screen: "workspaces" }),
  },
  {
    id: "open-tasks",
    title: "Tasks",
    group: "Navigation",
    menu: "View",
    icon: "check",
    shortcut: ["mod", "shift", "J"],
    enabled: (ctx) => !ctx.dialogOpen,
    run: () => useRouterStore.getState().navigate({ screen: "tasks" }),
  },
  {
    id: "open-review",
    title: "Review all changes",
    group: "Actions",
    menu: "View",
    icon: "diff",
    shortcut: ["shift", "mod", "D"],

    enabled: (ctx) => canUseRightSidebar(ctx) && Boolean(ctx.activeRepo),
    run: () => showChangesScreen(),
  },
  {
    id: "open-commit",
    title: "Commit staged changes…",
    group: "Actions",
    menu: "Git",
    icon: "commit",
    enabled: (ctx) => canUseRightSidebar(ctx) && Boolean(ctx.activeRepo),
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
    id: "search-settings",
    title: "Search Settings",
    group: "Actions",
    icon: "search",
    shortcut: ["mod", "F"],
    enabled: (ctx) => ctx.screen === "settings" && !ctx.paletteOpen && settingsDialogActive(),
    run: () => requestFocus("settings-search"),
  },
  {
    id: "open-settings",
    title: "Open Settings…",
    group: "Actions",
    menu: "File",
    icon: "settings",
    shortcut: ["mod", ","],
    enabled: (ctx) => !ctx.dialogOpen || (ctx.screen === "settings" && settingsDialogActive()),
    run: (ctx) => ctx.screen === "settings" ? useRouterStore.getState().goBack() : openSettingsScreen("general"),
  },
];

export const commandRegistry = createCommandRegistry(
  APP_COMMANDS,
  () => useSettingsStore.getState().settings.shortcutOverrides,
);

export function runCommand(id: string): boolean {
  return commandRegistry.execute(id, readCommandContext());
}

export function getCommandShortcut(id: string): string[] | undefined {
  return commandRegistry.get(id)?.shortcut;
}

function closeOpenMenus() {
  document.querySelectorAll<HTMLElement>('[role="menu"]').forEach((menu) =>
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: false, cancelable: true })),
  );
}

export function handleGlobalCommandKey(event: KeyboardEvent): boolean {
  if (event.isComposing || (osPlatform === "win" && event.getModifierState?.("AltGraph"))) return false;
  const ctx = readCommandContext();
  const matched = commandRegistry.matchKeyEvent(event, ctx, osPlatform);
  if (
    ctx.paletteOpen &&
    !["command-palette", "jump-palette", "quick-open"].includes(
      matched?.id ?? "",
    )
  )
    return false;
  if (!matched) return false;
  event.preventDefault();
  closeOpenMenus();
  void matched.run(ctx);
  return true;
}
