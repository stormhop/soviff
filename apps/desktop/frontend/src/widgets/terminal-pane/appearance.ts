import { msg } from "../../shared/i18n/use-translate";
import type { ITheme, Terminal } from "@xterm/xterm";
import type { AppSettings } from "../../entities/settings/model/settings-store";
import { knownTheme } from "../../shared/lib/app-themes";
import {
  appTerminalThemes,
  minimumTerminalContrast,
  solarizedThemes,
  terminalThemes,
} from "./themes";

const colorKeys = new Set([
  ...Object.keys(terminalThemes.dark),
  "selectionInactiveBackground",
  "scrollbarSliderBackground",
  "scrollbarSliderHoverBackground",
  "scrollbarSliderActiveBackground",
]);

export function validateTerminalColors(text: string) {
  let colors: unknown;
  try {
    colors = JSON.parse(text);
  } catch {}
  if (!colors || typeof colors !== "object" || Array.isArray(colors)) {
    throw new Error(msg("Enter a JSON object of terminal colors"));
  }
  for (const [key, value] of Object.entries(colors)) {
    if (!colorKeys.has(key)) throw new Error(msg("Unknown terminal color “{{key}}”", { key }));
    if (typeof value !== "string" || !CSS.supports("color", value) || value.includes("var(")) {
      throw new Error(msg("Invalid color for “{{key}}”", { key }));
    }
  }
  return text;
}

function cursorColor(color: string, opacity: number) {
  if (opacity === 1) return color;
  if (!/^#[a-f0-9]{6}$/i.test(color)) {
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return color;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return `rgba(${r}, ${g}, ${b}, ${opacity * a / 255})`;
  }
  return color + Math.round(opacity * 255).toString(16).padStart(2, "0");
}

export function applyTerminalAppearance(
  term: Terminal,
  host: HTMLElement,
  s: AppSettings,
) {
  const dark =
    s.terminalTheme === "dark" ||
    (s.terminalTheme === "match" &&
      document.documentElement.classList.contains("dark"));
  let colors: ITheme = {};
  try {
    colors = JSON.parse(dark ? s.terminalDarkColors : s.terminalLightColors);
  } catch {}
  const selected = dark ? s.terminalDarkTheme : s.terminalLightTheme;
  const appTheme = dark ? knownTheme("dark", s.darkTheme) : knownTheme("light", s.lightTheme);
  const base =
    selected === "solarized"
      ? solarizedThemes[dark ? "dark" : "light"]
      : selected !== "soviff"
        ? appTerminalThemes[knownTheme(dark ? "dark" : "light", selected)]
        : s.terminalTheme === "light" && appTheme === "light"
          ? terminalThemes.tangoLight
          : appTerminalThemes[appTheme];
  const theme = { ...base, ...colors, overviewRulerBorder: "transparent" };
  const matchesApp = s.terminalTheme === "match" && selected === "soviff";
  if (matchesApp) {
    const styles = getComputedStyle(document.documentElement);
    const background = styles.getPropertyValue("--terminal-background").trim();
    const foreground = styles.getPropertyValue("--foreground").trim();
    theme.background = colors.background ?? background;
    theme.foreground = colors.foreground ?? foreground;
    theme.cursorAccent = colors.cursorAccent ?? background;
  }
  theme.cursor = cursorColor(theme.cursor, s.terminalCursorOpacity);
  Object.assign(term.options, {
    fontFamily: s.terminalFont,
    fontSize: s.terminalSize,
    fontWeight: s.terminalWeight,
    lineHeight: s.terminalLineHeight,
    cursorStyle: s.terminalCursor,
    cursorBlink: s.terminalBlink,
    drawBoldTextInBrightColors: s.terminalBoldBright,
  });
  const current = term.options.theme;
  const keys = Object.keys(theme) as (keyof ITheme)[];
  if (
    !current ||
    keys.length !== Object.keys(current).length ||
    keys.some((key) => theme[key] !== current[key])
  ) {
    term.options.theme = theme;
  }
  const thumb = (custom: string | undefined, strength: number) =>
    custom ?? (matchesApp ? "" : `color-mix(in srgb, ${theme.foreground} ${strength}%, transparent)`);
  host.style.setProperty("--scrollbar-thumb", thumb(colors.scrollbarSliderBackground, 32));
  host.style.setProperty("--scrollbar-thumb-hover", thumb(colors.scrollbarSliderHoverBackground, 52));
  host.style.backgroundColor = theme.background;
  term.options.minimumContrastRatio =
    s.terminalMinimumContrast ||
    minimumTerminalContrast(getComputedStyle(host).backgroundColor, dark);
}
