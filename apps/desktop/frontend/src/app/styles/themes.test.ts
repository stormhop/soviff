import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { appThemes } from "../../shared/lib/app-themes";
import { appTerminalThemes } from "../../widgets/terminal-pane/themes";
import { loadCodeTheme } from "../../shared/highlight/themes";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const tokens = read("./tokens.css");
const page = read("../../../index.html");

const blocks = [...tokens.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
  selectors: selector.trim().split(/,\s*/),
  values: Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()])),
}));

function values(id: string, scheme: string): Record<string, string> {
  const own = (selector: string) => blocks.filter((block) => block.selectors.includes(selector)).map((block) => block.values);
  return Object.assign(
    {},
    ...own(":root"),
    ...(scheme === "dark" ? own(".dark") : []),
    ...own(`[data-scheme="${id}"]`),
    ...own(`:root[data-theme="${id}"]`),
  );
}

function color(theme: Record<string, string>, name: string, backdrop?: string): string {
  let value = theme[name];
  for (let depth = 0; depth < 8; depth++) {
    const reference = value?.match(/^var\((--[\w-]+)(?:,\s*(.+))?\)$/);
    if (!reference) break;
    value = theme[reference[1]] ?? reference[2];
  }
  const blend = value?.match(/^color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, (?:var\((--[\w-]+)\)|transparent)\)$/);
  if (blend) {
    const base = blend[3] ? color(theme, blend[3]) : backdrop;
    if (!base) throw new Error(`Missing backdrop for ${name}`);
    return mix(color(theme, blend[1]), base, Number(blend[2]) / 100);
  }
  if (value === "#fff") value = "#ffffff";
  if (!/^#[\da-f]{6}$/.test(value ?? "")) throw new Error(`${name} is ${value}`);
  return value;
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: string, second: string) {
  const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

function lab(hex: string) {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459045 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function distance(first: string, second: string) {
  const other = lab(second);
  return Math.hypot(...lab(first).map((value, index) => value - other[index]));
}

function mix(first: string, second: string, share: number) {
  return "#" + [1, 3, 5].map((index) => Math.round(
    Number.parseInt(first.slice(index, index + 2), 16) * share + Number.parseInt(second.slice(index, index + 2), 16) * (1 - share),
  ).toString(16).padStart(2, "0")).join("");
}

const hues = ["red", "green", "amber", "blue", "purple", "orange", "syntax-keyword", "syntax-number", "syntax-function"];
const signals = ["destructive", "status-success", "status-success-text", "status-warning", "status-warning-text", "status-merged", "agent-working", "agent-working-text", "agent-question", "ai-action-accent", "git-decoration-added", "git-decoration-modified", "git-decoration-deleted", "git-decoration-renamed", "git-decoration-untracked", "inbox-accent", "inbox-green", "inbox-amber", "inbox-red", "inbox-violet"];

describe.each(appThemes)("$name theme", ({ id, scheme }) => {
  const theme = values(id, scheme);
  const baseNames = ["rail", "side", "body", "card"];
  const surfaceNames = [...baseNames, "hover", "active"].map(name => "--workspace-" + name);
  const surfaces = [...surfaceNames, "--frame-hover", "--frame-active", "--selection-surface"].map(name => [name, color(theme, name)]);
  const controls = baseNames.flatMap(name => ["--control-fill", "--control-hover"].map(fill => [
    fill + " on " + name, color(theme, fill, color(theme, "--workspace-" + name)),
  ]));
  const text = ["ink", "sub", "hint", "accent", "solid"].map(name => "--workspace-" + name);
  const weakPairs = (names: string[], backgrounds: string[][]) => names.flatMap(name =>
    backgrounds.filter(([, bg]) => contrast(color(theme, name), bg) < 4.5).map(([label]) => name + " on " + label),
  );

  it("keeps the frame, its controls and the sheet distinct and readable", () => {
    const rail = color(theme, "--workspace-rail");
    const ink = color(theme, "--workspace-ink");
    const sub = color(theme, "--workspace-sub");
    const surface = (name: string, percent: number) => {
      expect(theme[name]).toBe(`color-mix(in srgb, var(--workspace-ink) ${percent}%, var(--workspace-rail))`);
      return mix(ink, rail, percent / 100);
    };
    const hover = surface("--frame-hover", 6);
    const active = surface("--frame-active", 11);
    for (const background of [rail, hover, active]) {
      for (const text of [ink, sub]) expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(rail, hover)).toBeGreaterThanOrEqual(1.07);
    expect(contrast(hover, active)).toBeGreaterThanOrEqual(1.07);
    expect(contrast(rail, color(theme, "--workspace-body"))).toBeGreaterThanOrEqual(1.08);
  });

  it("keeps interface text readable on every surface", () => {
    expect(weakPairs(text, surfaces)).toEqual([]);
    expect(weakPairs(["--chat-foreground", "--chat-code-foreground", "--chat-link"], surfaces)).toEqual([]);
  });

  it("keeps text readable on borderless controls", () => {
    expect(weakPairs(text, controls)).toEqual([]);
  });

  it("keeps button labels and dock counters readable", () => {
    for (const fill of ["--primary", "--primary-hover", "--hue-blue", "--hue-orange"]) {
      expect(contrast(color(theme, "--primary-foreground"), color(theme, fill)), fill).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(color(theme, "--destructive-foreground"), color(theme, "--destructive-hover"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps focus, scrollbars, switches and the Jira logo visible", () => {
    for (const [label, bg] of surfaces) {
      for (const token of ["--composer-ring", "--scrollbar-thumb", "--scrollbar-thumb-hover", "--jira-brand"]) {
        expect(contrast(color(theme, token, bg), bg), token + " on " + label).toBeGreaterThanOrEqual(3);
      }
    }
    const thumb = color(theme, "--switch-thumb");
    expect(contrast(thumb, color(theme, "--primary"))).toBeGreaterThanOrEqual(3);
    for (const name of baseNames) {
      const base = color(theme, "--workspace-" + name);
      const track = color(theme, "--switch-track", base);
      expect(contrast(track, thumb)).toBeGreaterThanOrEqual(3);
      expect(contrast(track, base)).toBeGreaterThanOrEqual(3);
    }
  });

  it("distinguishes space icons on their tinted tiles", () => {
    const names = ["muted-foreground", "status-warning", "status-success", "board-sand", "agent-working", "status-merged",
      "board-rose", "space-orange", "space-lime", "space-teal", "space-cyan", "space-magenta"];
    for (const name of names) {
      const icon = color(theme, "--" + name);
      for (const surface of ["--workspace-card", "--workspace-active"]) {
        expect(contrast(icon, mix(icon, color(theme, surface), 0.12)), name + " on " + surface).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("defines its own full set of colors", () => {
    const own = Object.assign({}, ...blocks.filter((block) => block.selectors.includes(`[data-scheme="${id}"]`)).map((block) => block.values));
    expect(hues.filter((name) => !/^#[\da-f]{6}$/.test(own["--hue-" + name] ?? ""))).toEqual([]);
  });

  it("keeps status and Git colors readable on content, rows and tinted badges", () => {
    expect(weakPairs(signals.map(name => "--" + name), [...surfaces, ...controls])).toEqual([]);
    const weak = signals.filter(name => {
      const tone = color(theme, "--" + name);
      return ["rail", "body", "card"].some(base => contrast(tone, mix(tone, color(theme, "--workspace-" + base), 0.14)) < 4.5);
    });
    expect(weak).toEqual([]);
    expect(contrast(color(theme, "--destructive-foreground"), color(theme, "--destructive"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(theme, "--inbox-on-solid"), color(theme, "--inbox-solid"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(theme, "--review-on-merge"), color(theme, "--review-merge"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps status colors apart from the text and from each other", () => {
    const tones = hues.slice(0, 6).map((name) => [name, color(theme, "--hue-" + name)]);
    const close = ["ink", "sub", "hint"].flatMap((text) => tones
      .filter(([, tone]) => distance(tone, color(theme, "--workspace-" + text)) < 0.07)
      .map(([name]) => `${name} and ${text}`));
    tones.forEach(([name, tone], index) => tones.slice(index + 1).forEach(([other, next]) => {
      if (distance(tone, next) < 0.045) close.push(`${name} and ${other}`);
    }));
    expect(close).toEqual([]);
  });

  it("separates hover, selection and hairlines from the surface below", () => {
    const pairs = [["hover", "side", 1.08], ["hover", "body", 1.12], ["hover", "card", 1.08], ["active", "hover", 1.07], ["subline", "body", 1.1], ["subline", "card", 1.06], ["line", "card", 1.12]] as const;
    expect(pairs.filter(([above, below, minimum]) =>
      contrast(color(theme, "--workspace-" + above), color(theme, "--workspace-" + below)) < minimum)).toEqual([]);
  });

  it("paints the window, terminal and code in the same theme", async () => {
    const body = color(theme, "--workspace-body");
    expect(page).toContain(`html[data-theme="${id}"] { background: ${body} }`);
    expect(page.match(new RegExp(`${scheme}: (\\[.*?\\])`))?.[1]).toContain(`"${id}"`);
    if (id !== "dark") expect(appTerminalThemes[id].background).toBe(body);
    const code = await loadCodeTheme(id);
    expect(code.type).toBe(scheme);
    expect(code.tokenColors?.length).toBeGreaterThan(5);
  });
});
