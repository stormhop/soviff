export type ThemeMode = "dark" | "light" | "system";
export type FrameMode = "csd" | "system";
export type EditorTarget = "goland" | "vscode" | "zed" | "cursor";

export type UIPreferences = {
  themeMode: ThemeMode;
  frameMode: FrameMode;
  wrapLines: boolean;
  codeFontSize: number;
  pushAfter: boolean;
  collapseViewed: boolean;
  notifyApproval: boolean;
  notifyDone: boolean;
  defaultEditor: EditorTarget;
};

export const DEFAULT_UI_PREFS: UIPreferences = {
  themeMode: "dark",
  frameMode: "csd",
  wrapLines: false,
  codeFontSize: 12,
  pushAfter: false,
  collapseViewed: true,
  notifyApproval: true,
  notifyDone: true,
  defaultEditor: "goland",
};

export function resolveIsLight(mode: ThemeMode): boolean {
  if (mode === "light") return true;
  if (mode === "dark") return false;
  return matchMedia("(prefers-color-scheme: light)").matches;
}
