import type { ITheme, Terminal } from "@xterm/xterm";
import type { AppSettings } from "../../entities/settings/model/settings-store";
import {
  minimumTerminalContrast,
  solarizedThemes,
  terminalThemes,
} from "./themes";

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
  const mocha =
    dark &&
    (selected === "catppuccin-mocha" ||
      (selected === "hunklo" && s.darkTheme === "catppuccin-mocha"));
  const base =
    selected === "solarized"
      ? solarizedThemes[dark ? "dark" : "light"]
      : mocha
        ? terminalThemes.catppuccinMocha
        : terminalThemes[dark ? "dark" : "light"];
  const theme = { ...base, ...colors, overviewRulerBorder: "transparent" };
  if (s.terminalCursorOpacity < 1 && /^#[0-9a-f]{6}$/i.test(theme.cursor)) {
    theme.cursor += Math.round(s.terminalCursorOpacity * 255)
      .toString(16)
      .padStart(2, "0");
  }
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
  host.style.backgroundColor = theme.background;
  term.options.minimumContrastRatio =
    s.terminalMinimumContrast ||
    minimumTerminalContrast(getComputedStyle(host).backgroundColor, dark);
}
