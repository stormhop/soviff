import type { DarkTheme, LightTheme } from "../lib/app-themes";

export type CodeThemePair = { light: LightTheme; dark: DarkTheme };

export type HighlightToken = {
  content: string;
  dark?: string;
  light?: string;
  fontStyle?: number;
};

export type HighlightLine = HighlightToken[];

export type HighlightRequest = {
  id: number;
  code: string;
  lang: string;
  themes: CodeThemePair;
};

export type HighlightResponse =
  | {
      id: number;
      lines: HighlightLine[];
    }
  | {
      id: number;
      error: string;
    };
