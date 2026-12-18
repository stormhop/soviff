import type { AppSettings } from "../../entities/settings/model/settings-store";

type FontSettings = Pick<AppSettings, "codeFontSize" | "editorFont" | "terminalFont">;

export function editorTypography(settings: FontSettings, surface: "editor" | "diff") {
  const family = settings.editorFont.trim() || settings.terminalFont.trim();
  const fontFamily = family ? family + ", Consolas, monospace" : "monospace";
  const fontSize = settings.codeFontSize - (surface === "diff" ? 0.5 : 0);
  return { fontFamily, fontSize, lineHeight: Math.round(fontSize * 1.5) };
}
