export type ThemeMode = "dark" | "light" | "system";
export type DarkTheme = "dark" | "catppuccin-mocha";
export type AppTheme = "light" | "dark" | "catppuccin-mocha";
export type FrameMode = "csd" | "system";
export type EditorTarget = "goland" | "vscode" | "zed" | "cursor";

export type UIPreferences = {
  themeMode: ThemeMode;
  darkTheme: DarkTheme;
  frameMode: FrameMode;
  wrapLines: boolean;
  codeFontSize: number;
  pushAfter: boolean;
  collapseViewed: boolean;
  notifyApproval: boolean;
  notifyDone: boolean;
  defaultEditor: EditorTarget;
};
