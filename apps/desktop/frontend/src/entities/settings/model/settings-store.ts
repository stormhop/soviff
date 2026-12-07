import { msg } from "../../../shared/i18n/use-translate";
import type {OnboardingProgress} from "../../session/model/generated";
import { create } from "zustand";
import { useWorkspaceStore } from "../../ui-layout/model/ui-layout-store";
import { api } from "../../../shared/api/client";
import type { ApprovalMode } from "../../harness/model/types";
import type { DarkTheme, AppTheme, EditorTarget, FrameMode, ThemeMode } from "../../harness/model/ui-prefs";

export type AppSettings = {
  onboarding?: OnboardingProgress;
 hostedReview:{sources:Record<string,boolean>;draft:boolean;open:boolean;template:boolean;jiraCasing:string};
  hiddenStatusSegments: string[];
  usageDetailed: boolean;
  usageRemaining: boolean;
  pollClaudeUsage: boolean;
  promptCacheTimerEnabled: boolean;
  promptCacheTtlMs:number;
  checkAgentCliUpdates: boolean;
  shareCodexHistory: boolean;
  claudeAccountSwitchRunningSessions: "ask" | "restart" | "keep";
  antigravityAccountSwitchRunningSessions: "ask" | "restart" | "keep";
terminalShellArgs:string;askBeforeClosingRunningTerminals:boolean;terminalLightTheme:string;terminalDarkTheme:string;
  terminalShell: string;
  terminalLimit: number;
  terminalScrollback: number;
  terminalFont: string;
  terminalSize: number;
  terminalWeight: string;
  terminalLineHeight: number;
  terminalCursor: string;
  terminalBlink: boolean;
  terminalGPU: boolean;
  terminalBoldBright: boolean;
  terminalMinimumContrast: number;
  terminalInlineImages: boolean;
  terminalLigatures: boolean;
  terminalOptionAlt: boolean;
  terminalCopySelect: boolean;
  terminalRightPaste: boolean;
  terminalFocusMouse: boolean;
  terminalClipboard: boolean;
  terminalTheme: string;
  terminalInactiveOpacity: number;
  terminalCursorOpacity: number;
  terminalDarkColors: string;
  terminalLightColors: string;
  orchestrationEnabled: boolean;
  maximumParallelWorkers: number;
  nestedWorkerMaxDepth: number;
  orchestrationAutoCloseWorkers: boolean;
  workersInheritPermissions: boolean;
  coordinatorApprovals: boolean;
  chatQueueFollowups: boolean;
  chatSendWithModifier: boolean;
  chatAutoContinue: boolean;
  skipCodexResetConfirmation: boolean;
  agentPermissionDefault: string;
  agentPermissionOverrides: Record<string, string>;
  agentDefaultArgs: Record<string, string>;
  disabledAgents: string[];
  chatWidth: "comfortable" | "wide" | "full";
  generatedChatTitles: boolean;
  keepComputerAwake: string;
  agentWorkspaceTrustEnabled: boolean;
  shortcutOverrides: Record<string, string[][]>;
  terminalShortcutPolicy: string;
  autoCleanup: boolean;
  deleteWorkspaceChats: boolean;
  alwaysForceDelete: boolean;
  cleanupMerged: boolean;
  cleanupUnchanged: boolean;
  cleanupUnchangedDays: number;
  cleanupInactive: boolean;
  cleanupInactiveDays: number;
  cleanupAction: string;
  cleanupKeepWhen: string;

  newWorkspaceAgent?: string;
  newWorkspaceMode?: ApprovalMode;
  workspaceDirectory?: string;
  defaultWorktreeName?: string;
  branchPrefix?: string;
  keepLocalMainUpToDate?: boolean;
  provider: string;
  automaticAgent: boolean;
  mode: ApprovalMode;
  effort: string;
  worktree: boolean;
  retry: boolean;
  testCommand?: string;
  testCommands?: Record<string, string>;
  uiLanguage: import("../../../shared/i18n/language").LanguagePreference;
  themeMode: ThemeMode;
  darkTheme: DarkTheme;
  frameMode: FrameMode;
  reviewLayout: "unified" | "split";
  gitFileDiffLayout: "unified" | "split";
  dockLayout: "unified" | "split";
  editorPreviewTabsEnabled: boolean;
  ctrlTabOrderMode: "mru" | "visual";
  confirmClosePinnedTab: boolean;
  diffShowWhitespace: boolean;
  editorAutoSave: boolean;
  editorAutoSaveDelayMs: number;
  editorWordWrap: boolean;
  editorMinimap: boolean;
  editorFont: string;
  editorSpellcheck: boolean;
  editorFinalNewline: boolean;
  markdownView: string;
  collapseUnchanged: boolean;
  wrapLines: boolean;
  codeFontSize: number;
  sourceControlGroupOrder?:string;
  sourceControlCompareAgainstUpstream: boolean;
  commitMessageRecipe?:string;
  pushAfter: boolean;
  collapseViewed: boolean;
  notificationsEnabled: boolean;
  suppressWhileFocused: boolean;
  notifyBell: boolean;
  notifyChecks: boolean;
  terminalMiddleClickBehavior: string;
  chatLinkClickBehavior: string;
  browserHome:string; browserZoom:number; browserSearch:string; browserRouting:string; browserLabels:boolean;
  showAutomations:boolean;
  agentDashboard: boolean;
  dashboardShowIdle: boolean;
  notificationSound: string;
  notificationVolume: number;
  workspaceStatuses: string;
  workspaceBoardStatuses?: import("../../workspace/model/workspace-statuses").WorkspaceBoardStatus[];
  workspaceBoardColumnWidth?: number;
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
  hiddenStatusSegments: [],
  usageDetailed: false,
  usageRemaining: false,
  pollClaudeUsage: false,
  promptCacheTimerEnabled: false,
  promptCacheTtlMs: 300000,
  checkAgentCliUpdates: true,
  shareCodexHistory: true,
  claudeAccountSwitchRunningSessions: "ask",
  antigravityAccountSwitchRunningSessions: "ask",
terminalShellArgs:"-l",askBeforeClosingRunningTerminals:true,terminalLightTheme:"hunklo",terminalDarkTheme:"hunklo",
  terminalShell: "",
  terminalLimit: 0,
  terminalScrollback: 10000,
  terminalFont: "SF Mono, Menlo, Monaco, monospace",
  terminalSize: 14,
  terminalWeight: "500",
  terminalLineHeight: 1.0,
  terminalCursor: "block",
  terminalBlink: true,
  terminalGPU: true,
  terminalBoldBright: true,
  terminalMinimumContrast: 0,
  terminalInlineImages: true,
  terminalLigatures: false,
  terminalOptionAlt: true,
  terminalCopySelect: false,
  terminalRightPaste: false,
  terminalFocusMouse: false,
  terminalClipboard: false,
  terminalTheme: "match",
  terminalInactiveOpacity: 1,
  terminalCursorOpacity: 1,
  terminalDarkColors: "{}",
  terminalLightColors: "{}",
  orchestrationEnabled: false,
  maximumParallelWorkers: 4,
  nestedWorkerMaxDepth: 4,
  orchestrationAutoCloseWorkers: true,
  workersInheritPermissions: true,
  coordinatorApprovals: false,
  chatQueueFollowups: true,
  chatSendWithModifier: false,
  chatAutoContinue: true,
  skipCodexResetConfirmation: false,
  agentPermissionDefault: "full-access",
  agentPermissionOverrides: {},
  agentDefaultArgs: {},
  disabledAgents: [],
  chatWidth: "comfortable",
  sourceControlCompareAgainstUpstream: false,
  generatedChatTitles: false,
  keepComputerAwake: "off",
  agentWorkspaceTrustEnabled: true,
  shortcutOverrides: {},
  terminalShortcutPolicy: "hunklo-first",
  autoCleanup: false,
  deleteWorkspaceChats: false,
  alwaysForceDelete: false,
  cleanupMerged: false,
  cleanupUnchanged: false,
  cleanupUnchangedDays: 1,
  cleanupInactive: false,
  cleanupInactiveDays: 30,
  cleanupAction: "archive",
  cleanupKeepWhen: "any-local-files",

  provider: "",
  automaticAgent: false,
  mode: "auto",
  effort: "medium",
  worktree: false,
  retry: true,
  testCommand: "",
  uiLanguage: "system",
  themeMode: "system",
  darkTheme: "catppuccin-mocha",
  frameMode: "csd",
  reviewLayout: "unified",
  gitFileDiffLayout: "unified",
  dockLayout: "unified",
  editorPreviewTabsEnabled: true,
  ctrlTabOrderMode: "mru",
  confirmClosePinnedTab: true,
  diffShowWhitespace: false,
  editorAutoSave:false, editorAutoSaveDelayMs:1000, editorWordWrap:true, editorMinimap:false, editorFont:"", editorFinalNewline:false, editorSpellcheck:false, markdownView:"Rich", collapseUnchanged:false,
  wrapLines: false,
  codeFontSize: 12,
  pushAfter: false,
  collapseViewed: true,
  notificationsEnabled: true,
  suppressWhileFocused: true,
  notifyBell: true,
  notifyChecks: true,
  hostedReview:{sources:{},draft:false,open:false,template:true,jiraCasing:"uppercase"},
  terminalMiddleClickBehavior: "open",
  chatLinkClickBehavior: "actions",
  browserHome:"",browserZoom:100,browserSearch:"Google",browserRouting:"hunklo",browserLabels:true,
  showAutomations:true,
  agentDashboard: true,
  dashboardShowIdle: false,
  notificationSound: "System Default",
  notificationVolume: 80,
  workspaceStatuses: "",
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

export function resolveAppTheme(
  mode: ThemeMode,
  darkTheme: DarkTheme | string | undefined,
  systemLight: boolean,
): AppTheme {
  if (resolveLightTheme(mode, systemLight)) return "light";
  return darkTheme === "dark" ? "dark" : "catppuccin-mocha";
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
        if (("usageDetailed" in patch && !("usageDetailed" in saved)) ||
            ("usageRemaining" in patch && !("usageRemaining" in saved))) {
          throw new Error(msg("Reopen Hunklo to use the updated usage panel."));
        }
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
