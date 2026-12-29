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

function color(theme: Record<string, string>, name: string): string {
  let value = theme[name];
  for (let depth = 0; depth < 8; depth++) {
    const reference = value?.match(/^var\((--[\w-]+)(?:,\s*(.+))?\)$/);
    if (!reference) break;
    value = theme[reference[1]] ?? reference[2];
  }
  if (value === "#fff") value = "#ffffff";
  if (!/^#[\da-f]{6}$/.test(value ?? "")) throw new Error(`${name} is ${value}`);
  return value;
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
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

  it("keeps interface text readable on every surface", () => {
    const surfaces = ["rail", "side", "body", "card", "hover"];
    const weak = [["ink", "active"], ["sub", "active"], ["accent", "active"], ...["ink", "sub", "hint", "accent"].flatMap((text) => surfaces.map((surface) => [text, surface]))]
      .filter(([text, surface]) => contrast(color(theme, "--workspace-" + text), color(theme, "--workspace-" + surface)) < 4.5);
    expect(weak).toEqual([]);
    expect(contrast(color(theme, "--primary-foreground"), color(theme, "--primary"))).toBeGreaterThanOrEqual(4.5);
  });

  it("defines its own full set of colors", () => {
    const own = Object.assign({}, ...blocks.filter((block) => block.selectors.includes(`[data-scheme="${id}"]`)).map((block) => block.values));
    expect(hues.filter((name) => !/^#[\da-f]{6}$/.test(own["--hue-" + name] ?? ""))).toEqual([]);
  });

  it("keeps status and Git colors readable on content, rows and tinted badges", () => {
    const body = color(theme, "--workspace-body");
    const weak = signals.filter((name) => {
      const tone = color(theme, "--" + name);
      const on = (surface: string) => contrast(tone, color(theme, "--workspace-" + surface));
      return ["side", "body", "card"].some((surface) => on(surface) < 4.5)
        || on("hover") < 4 || on("active") < 3.5
        || contrast(tone, mix(tone, body, 0.14)) < 4.5;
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
