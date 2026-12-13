import type { IconName } from "../ui/Icon";
import type { Route } from "../router/hash-router";

export type CommandPlatform = "mac" | "win" | "linux";

export type CommandContext = {
  screen: Route["screen"];
  activeRepo: string;
  hasSnapshot: boolean;
  hasDiff: boolean;
  hasReviewContext: boolean;
  sidebarOpen: boolean;
  workspaceBoardOpen: boolean;
  dockOpen: boolean;
  paletteOpen: boolean;
  dialogOpen: boolean;
  light: boolean;
};

export type CommandGroup = "Actions" | "Navigation" | "View" | "Review";
export type NativeMenuGroup = "File" | "View" | "Git";

export type CommandDefinition = {
  id: string;
  title: string | ((ctx: CommandContext) => string);
  group: CommandGroup;
  menu?: NativeMenuGroup;
  icon?: IconName | ((ctx: CommandContext) => IconName);
  shortcut?: string[];
  altShortcuts?: string[][];
  showInPalette?: boolean;
  enabled: (ctx: CommandContext) => boolean;
  run: (ctx: CommandContext) => void | Promise<void>;
};

export type ResolvedPaletteCommand = {
  id: string;
  group: string;
  title: string;
  icon?: IconName;
  keys?: string[];
  run: () => void;
};

export type WailsMenuCommandDescriptor = {
  id: string;
  title: string;
  menu: NativeMenuGroup;
  accelerator?: string;
  enabled: boolean;
};
