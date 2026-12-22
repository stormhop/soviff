import type { AppTheme, DarkTheme, LightTheme } from "../../../shared/lib/app-themes";

export type ThemeMode = "dark" | "light" | "system";
export type { AppTheme, DarkTheme, LightTheme };
export type FrameMode = "csd" | "system";
export type EditorTarget = "goland" | "vscode" | "zed" | "cursor";

export type UIPreferences = {
  themeMode: ThemeMode;
  lightTheme: LightTheme;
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
