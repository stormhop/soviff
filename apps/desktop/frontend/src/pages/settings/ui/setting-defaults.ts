import type { Project } from "../../../entities/workspace/model/generated-workspace";
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
} from "../../../entities/settings/model/settings-store";

type EditableKey = {
  [K in keyof AppSettings]-?: NonNullable<AppSettings[K]> extends
    string | number | boolean
    ? K
    : never;
}[keyof AppSettings];

export const settingLabels = {
  editorPreviewTabsEnabled: "Preview tabs",
  ctrlTabOrderMode: "Cycle tabs in",
  uiLanguage: "Interface language",
  uiFontSize: "Interface font size",
  defaultEditor: "Open files in",
  confirmClosePinnedTab: "Confirm closing pinned tabs",
  askBeforeClosingRunningTerminals: "Ask before closing running terminals",
  editorAutoSave: "Auto save files",
  editorAutoSaveDelayMs: "Auto save delay (ms)",
  editorFinalNewline: "Insert final newline",
  editorFont: "Editor font family",
  codeFontSize: "Code font size",
  editorWordWrap: "Editor word wrap",
  editorMinimap: "Editor minimap",
  wrapLines: "Wrap long lines",
  diffShowWhitespace: "Show whitespace in diffs",
  collapseUnchanged: "Collapse unchanged regions",
  markdownView: "Default Markdown view",
  editorSpellcheck: "Markdown spellcheck",
  chatWidth: "Chat width",
  chatFontSize: "Chat font size",
  generatedChatTitles: "Generated chat titles",
  chatQueueFollowups: "Queue follow-ups",
  chatSendWithModifier: "Send with Command or Ctrl + Enter",
  chatAutoContinue: "Continue when a usage limit resets",
  turnUndo: "Undo agent turns",
  promptSuggestions: "Next message suggestions",
  voiceMicrophone: "Microphone for voice input",
  voiceLanguage: "Speech language",
  voiceWords: "Words to recognize",
  skipCodexResetConfirmation: "Skip Codex reset confirmation",
  terminalShell: "Default shell",
  terminalShellArgs: "Shell arguments",
  terminalLimit: "Running terminal limit",
  terminalScrollback: "Scrollback rows",
  terminalTheme: "Theme mode",
  terminalDarkTheme: "Dark theme",
  terminalLightTheme: "Light theme",
  terminalDarkColors: "Dark color overrides",
  terminalLightColors: "Light color overrides",
  terminalFont: "Font family",
  terminalSize: "Font size",
  terminalWeight: "Font weight",
  terminalLineHeight: "Line height",
  terminalLigatures: "Ligatures",
  terminalCursor: "Cursor shape",
  terminalBlink: "Blink cursor",
  terminalCursorOpacity: "Cursor opacity",
  terminalGPU: "GPU acceleration",
  terminalBoldBright: "Draw bold text in bright colors",
  terminalMinimumContrast: "Minimum contrast ratio",
  terminalInlineImages: "Inline images",
  terminalInactiveOpacity: "Inactive pane opacity",
  terminalOptionAlt: "Option as Alt",
  terminalCopySelect: "Copy on select",
  terminalRightPaste: "Right-click paste",
  terminalFocusMouse: "Focus follows mouse",
  terminalClipboard: "OSC 52 clipboard",
  chatLinkClickBehavior: "Plain click",
  terminalMiddleClickBehavior: "Middle click",
  orchestrationEnabled: "Agent orchestration",
  maximumParallelWorkers: "Maximum parallel workers",
  nestedWorkerMaxDepth: "Maximum nested worker depth",
  orchestrationAutoCloseWorkers: "Auto-close finished workers",
  workersInheritPermissions: "Workers inherit permissions",
  coordinatorApprovals: "Let coordinators approve worker permission prompts",
  workspaceDirectory: "Workspace directory",
  defaultWorktreeName: "Default new-worktree name",
  autoCleanup: "Automatically delete merged workspaces",
  cleanupInactiveDays: "Inactive for days",
  deleteWorkspaceChats: "Delete chats with deleted workspaces",
  alwaysForceDelete: "Always force delete",
  branchPrefix: "Branch prefix",
  pushAfter: "Push after commit",
  commitMessageRecipe: "Commit message recipe",
  sourceControlCompareAgainstUpstream: "Compare against the upstream branch",
  sourceControlGroupOrder: "Source control group order",
  notifyApproval: "Agent needs input",
  notifyDone: "Agent task complete",
  notifyBell: "Terminal bell",
  notifyChecks: "PR check failures",
  notifyServices: "Jira, GitLab and GitHub inbox events",
  suppressWhileFocused: "Suppress while focused",
  notificationsEnabled: "Enable notifications",
  notificationSound: "Notification sound",
  notificationVolume: "Notification volume",
  agentPermissionDefault: "Agent permissions",
  checkAgentCliUpdates: "Check for agent CLI updates",
  agentWorkspaceTrustEnabled: "Trust the folder when Soviff starts an agent",
  keepComputerAwake: "Keep computer awake",
  retry: "Retry transient errors",
  promptCacheTimerEnabled: "Cache timer",
  promptCacheTtlMs: "Timer duration",
  pollClaudeUsage: "Poll Claude usage",
  shareCodexHistory: "Share Codex history across accounts",
  gitFileDiffLayout: "Default diff view",
  usageDetailed: "Usage detail",
  usageRemaining: "Usage format",
  terminalShortcutPolicy: "Shortcuts in terminal",
} satisfies Partial<Record<EditableKey, string>>;

export const statusSegments = {
  codex: "Codex usage",
  claude: "Claude usage",
  antigravity: "Antigravity usage",
  activity: "Agent activity",
  ports: "Ports",
  resources: "Resource Manager",
  awake: "Keep awake",
  blame: "Git blame",
  "cli-updates": "CLI updates",
};

const reviewSettings = {
  "Draft by default": "draft",
  "Open review after creation": "open",
  "Use pull request template": "template",
  "Jira key casing": "jiraCasing",
} as const;

const keys = new Map(
  Object.entries(settingLabels).map(([key, label]) => [
    label,
    key as EditableKey,
  ]),
);
const segments = new Map(
  Object.entries(statusSegments).map(([key, label]) => [label, key]),
);

export function defaultValue(name: string) {
  if (name === "Status bar providers") return "";
  if (segments.has(name)) return true;
  if (name === "Usage detail") return "compact";
  if (name === "Usage format") return "used";
  if (name === "Refresh local base") return false;
  if (name === "Default agent") return "";
  if (name in reviewSettings)
    return DEFAULT_APP_SETTINGS.hostedReview[
      reviewSettings[name as keyof typeof reviewSettings]
    ];
  const key = keys.get(name);
  if (!key) return undefined;
  return DEFAULT_APP_SETTINGS[key] ?? "";
}

export function changedNames(settings: AppSettings) {
  const changed = new Set<string>();
  if (settings.headerProviders?.length) changed.add("Status bar providers");
  for (const [label, key] of keys) {
    if ((settings[key] ?? "") !== (DEFAULT_APP_SETTINGS[key] ?? ""))
      changed.add(label);
  }
  for (const [label, id] of segments) {
    if (settings.hiddenStatusSegments?.includes(id)) changed.add(label);
  }
  if (
    settings.themeMode !== DEFAULT_APP_SETTINGS.themeMode ||
    settings.lightTheme !== DEFAULT_APP_SETTINGS.lightTheme ||
    settings.darkTheme !== DEFAULT_APP_SETTINGS.darkTheme
  )
    changed.add("Theme");
  for (const [label, key] of Object.entries(reviewSettings)) {
    if (settings.hostedReview[key] !== DEFAULT_APP_SETTINGS.hostedReview[key])
      changed.add(label);
  }
  if (settings.provider && !settings.automaticAgent) changed.add("Default agent");
  if (settings.keepLocalMainUpToDate) changed.add("Refresh local base");
  return changed;
}

export type ProjectDefaults = Pick<Project, "displayName" | "badgeColor">;

export function changedProjectNames(p: Project, defaults?: ProjectDefaults) {
  const names = [
    defaults && p.displayName !== defaults.displayName && "Display name",
    (p.icon?.emoji || p.icon?.text) && "Project icon",
    p.icon?.type === "image" && !p.icon.source && "Icon image",
    defaults && p.badgeColor !== defaults.badgeColor && "Badge color",
    p.agentTrust === "denied" && "Agent Folder Trust",
  ];
  if (p.kind === "git") {
    names.push(
      p.worktreeBaseRef && "Default worktree base",
      p.branchPrefix && "Project branch prefix",
      p.keepLocalMainUpToDate != null && "Refresh local base",
      p.worktreeBasePath && "Worktree location",
      !!p.sharedPaths?.length && "Worktree shared paths",
      p.localSetup && "Setup script",
      p.localArchive && "Archive script",
      !!p.setupRunPolicy &&
        p.setupRunPolicy !== "run-by-default" &&
        "When to run setup",
      !!p.commandSourcePolicy &&
        p.commandSourcePolicy !== "auto" &&
        "Command source",
      p.setupAgentStartupPolicy && "Agent startup",
      Object.keys(p.sparsePresets ?? {}).length > 0 &&
        "Sparse checkout presets",
      p.trustedSetupHash && "Shared setup trust",
    );
  }
  return names.filter(Boolean).join("|");
}
