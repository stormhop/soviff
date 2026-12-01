import { create } from "zustand";
import { useWorkspaceStore } from "../../workspace/model/workspace-store";
import { api } from "../../../shared/api/client";
import type { ApprovalMode } from "../../harness/model/types";
import type { EditorTarget, FrameMode, ThemeMode } from "../../harness/model/ui-prefs";

export type AppSettings = {
  provider: string;
  mode: ApprovalMode;
  effort: string;
  worktree: boolean;
  retry: boolean;
  testCommand?: string;
  testCommands?: Record<string, string>;
  themeMode: ThemeMode;
  frameMode: FrameMode;
  reviewLayout: "unified" | "split";
  dockLayout: "unified" | "split";
  wrapLines: boolean;
  codeFontSize: number;
  pushAfter: boolean;
  collapseViewed: boolean;
  notifyApproval: boolean;
  notifyDone: boolean;
  defaultEditor: EditorTarget;
  permissions: PermissionsSettings;
  mcpServers: MCPServer[];
};

export type PermissionRule = {
  pattern: string;
  tool: string;
  action: "allow" | "deny" | "ask";
  scope: "project" | "all";
  project?: string;
  provider?: string;
};

export type PermissionsSettings = {
  allowedTools: string[];
  disallowedTools: string[];
  rules: PermissionRule[];
};

export type MCPServer = {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  provider: "",
  mode: "auto",
  effort: "medium",
  worktree: false,
  retry: true,
  testCommand: "",
  themeMode: "dark",
  frameMode: "csd",
  reviewLayout: "split",
  dockLayout: "unified",
  wrapLines: false,
  codeFontSize: 12,
  pushAfter: false,
  collapseViewed: true,
  notifyApproval: true,
  notifyDone: true,
  defaultEditor: "goland",
  permissions: { allowedTools: [], disallowedTools: [], rules: [] },
  mcpServers: [],
};

function readSystemLight(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: light)").matches;
}

export function resolveLightTheme(mode: ThemeMode, systemLight: boolean): boolean {
  if (mode === "light") return true;
  if (mode === "dark") return false;
  return systemLight;
}

type SettingsState = {
  settings: AppSettings;
  loaded: boolean;
  systemLight: boolean;
  loadSettings: () => Promise<AppSettings>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<boolean>;
  setSystemLight: (light: boolean) => void;
  toggleTheme: () => void;
};

let pendingSave: Promise<unknown> = Promise.resolve();
let confirmed = DEFAULT_APP_SETTINGS;
const pendingPatches = new Map<symbol, Partial<AppSettings>>();

function projectedSettings() {
  return Object.assign({ ...confirmed }, ...pendingPatches.values()) as AppSettings;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_APP_SETTINGS,
  loaded: false,
  systemLight: readSystemLight(),
  loadSettings: async () => {
    try {
      const pending = pendingSave;
      await pending;
      const server = await api<Partial<AppSettings>>("settings/get");
      if (pending !== pendingSave) return get().settings;
      confirmed = { ...DEFAULT_APP_SETTINGS, ...server };
      const merged = projectedSettings();
      set({ settings: merged, loaded: true });
      return merged;
    } catch {
      set({ loaded: true });
      return get().settings;
    }
  },
  updateSettings: async (patch) => {
    const key = Symbol();
    pendingPatches.set(key, patch);
    set({ settings: projectedSettings() });
    const run = pendingSave.then(async () => {
      try {
        const saved = await api<AppSettings>("settings/set", { patch });
        confirmed = { ...DEFAULT_APP_SETTINGS, ...saved };
        return true;
      } catch (error) {
        useWorkspaceStore.getState().setToast(error instanceof Error ? error.message : String(error));
        return false;
      } finally {
        pendingPatches.delete(key);
        set({ settings: projectedSettings(), loaded: true });
      }
    });
    pendingSave = run;
    return run;
  },
  setSystemLight: (systemLight) => set({ systemLight }),
  toggleTheme: () => {
    const { settings, systemLight, updateSettings } = get();
    const isLight = resolveLightTheme(settings.themeMode, systemLight);
    void updateSettings({ themeMode: isLight ? "dark" : "light" });
  },
}));
