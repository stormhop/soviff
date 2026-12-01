import type { IconName } from "../ui/Icon";
import type {
  CommandContext,
  CommandDefinition,
  CommandPlatform,
  ResolvedPaletteCommand,
  WailsMenuCommandDescriptor,
} from "./types";

const MAC_KEY_LABELS: Record<string, string> = {
  mod: "⌘",
  shift: "⇧",
  alt: "⌥",
  enter: "↵",
  esc: "Esc",
  up: "↑",
  down: "↓",
};

const OTHER_KEY_LABELS: Record<string, string> = {
  mod: "Ctrl",
  shift: "Shift",
  alt: "Alt",
  enter: "Enter",
  esc: "Esc",
  up: "↑",
  down: "↓",
};

export function formatShortcut(keys: string[], platform: CommandPlatform = "mac"): string {
  const isMacPlatform = platform === "mac";
  const map = isMacPlatform ? MAC_KEY_LABELS : OTHER_KEY_LABELS;
  const parts = keys.map((k) => map[k] ?? k);
  return isMacPlatform ? parts.join("") : parts.join("+");
}

export function toWailsAccelerator(keys: string[]): string {
  const parts: string[] = [];
  for (const key of keys) {
    if (key === "mod") parts.push("CmdOrCtrl");
    else if (key === "shift") parts.push("Shift");
    else if (key === "alt") parts.push("Alt");
    else if (key === "enter") parts.push("Return");
    else if (key === "esc") parts.push("Escape");
    else parts.push(key.length === 1 ? key.toUpperCase() : key);
  }
  return parts.join("+");
}

export type KeyEventLike = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
};

export function matchesShortcut(
  keys: string[],
  event: KeyEventLike,
  platform: CommandPlatform = "mac",
): boolean {
  let needMod = false;
  let needShift = false;
  let needAlt = false;
  let mainKey = "";

  for (const token of keys) {
    const lower = token.toLowerCase();
    if (lower === "mod") needMod = true;
    else if (lower === "shift") needShift = true;
    else if (lower === "alt") needAlt = true;
    else mainKey = lower;
  }

  if (!mainKey) return false;
  const hasMod = platform === "mac" ? event.metaKey || event.ctrlKey : event.ctrlKey || event.metaKey;
  if (needMod !== hasMod) return false;
  if (needShift !== event.shiftKey) return false;
  if (needAlt !== event.altKey) return false;

  const pressed = event.key.toLowerCase();
  if (mainKey === "esc") return pressed === "escape";
  return pressed === mainKey;
}

export function resolveCommandTitle(cmd: CommandDefinition, ctx: CommandContext): string {
  return typeof cmd.title === "function" ? cmd.title(ctx) : cmd.title;
}

export function resolveCommandIcon(
  cmd: CommandDefinition,
  ctx: CommandContext,
): IconName | undefined {
  return typeof cmd.icon === "function" ? cmd.icon(ctx) : cmd.icon;
}

export type CommandRegistry = {
  register: (cmd: CommandDefinition) => () => void;
  registerMany: (cmds: CommandDefinition[]) => () => void;
  get: (id: string) => CommandDefinition | undefined;
  list: () => CommandDefinition[];
  isEnabled: (id: string, ctx: CommandContext) => boolean;
  execute: (id: string, ctx: CommandContext) => boolean;
  matchKeyEvent: (
    event: KeyEventLike,
    ctx: CommandContext,
    platform?: CommandPlatform,
  ) => CommandDefinition | undefined;
  getPaletteCommands: (ctx: CommandContext) => ResolvedPaletteCommand[];
  getWailsMenuItems: (ctx: CommandContext) => WailsMenuCommandDescriptor[];
};

export function createCommandRegistry(initialCommands: CommandDefinition[] = []): CommandRegistry {
  const map = new Map<string, CommandDefinition>();
  for (const cmd of initialCommands) {
    map.set(cmd.id, cmd);
  }

  const register = (cmd: CommandDefinition) => {
    map.set(cmd.id, cmd);
    return () => {
      if (map.get(cmd.id) === cmd) map.delete(cmd.id);
    };
  };

  const registerMany = (cmds: CommandDefinition[]) => {
    const cleanups = cmds.map((cmd) => register(cmd));
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  };

  const get = (id: string) => map.get(id);
  const list = () => Array.from(map.values());

  const isEnabled = (id: string, ctx: CommandContext) => {
    const cmd = map.get(id);
    return Boolean(cmd && cmd.enabled(ctx));
  };

  const execute = (id: string, ctx: CommandContext) => {
    const cmd = map.get(id);
    if (!cmd || !cmd.enabled(ctx)) return false;
    void cmd.run(ctx);
    return true;
  };

  const matchKeyEvent = (
    event: KeyEventLike,
    ctx: CommandContext,
    platform: CommandPlatform = "mac",
  ) => {
    for (const cmd of map.values()) {
      if (!cmd.enabled(ctx)) continue;
      if (cmd.shortcut && matchesShortcut(cmd.shortcut, event, platform)) {
        return cmd;
      }
      if (cmd.altShortcuts?.some((alt) => matchesShortcut(alt, event, platform))) {
        return cmd;
      }
    }
    return undefined;
  };

  const getPaletteCommands = (ctx: CommandContext): ResolvedPaletteCommand[] => {
    const out: ResolvedPaletteCommand[] = [];
    for (const cmd of map.values()) {
      if (cmd.showInPalette === false) continue;
      if (!cmd.enabled(ctx)) continue;
      out.push({
        id: cmd.id,
        group: cmd.group,
        title: resolveCommandTitle(cmd, ctx),
        icon: resolveCommandIcon(cmd, ctx),
        keys: cmd.shortcut,
        run: () => {
          void cmd.run(ctx);
        },
      });
    }
    return out;
  };

  const getWailsMenuItems = (ctx: CommandContext): WailsMenuCommandDescriptor[] => {
    const out: WailsMenuCommandDescriptor[] = [];
    for (const cmd of map.values()) {
      if (!cmd.menu) continue;
      out.push({
        id: cmd.id,
        title: resolveCommandTitle(cmd, ctx),
        menu: cmd.menu,
        accelerator: cmd.shortcut ? toWailsAccelerator(cmd.shortcut) : undefined,
        enabled: cmd.enabled(ctx),
      });
    }
    return out;
  };

  return {
    register,
    registerMany,
    get,
    list,
    isEnabled,
    execute,
    matchKeyEvent,
    getPaletteCommands,
    getWailsMenuItems,
  };
}
