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

describe.each(appThemes)("$name theme", ({ id, scheme }) => {
  const theme = values(id, scheme);

  it("keeps interface text readable on every surface", () => {
    const surfaces = ["rail", "side", "body", "card", "hover"];
    const weak = [["ink", "active"], ["sub", "active"], ["accent", "active"], ...["ink", "sub", "hint", "accent"].flatMap((text) => surfaces.map((surface) => [text, surface]))]
      .filter(([text, surface]) => contrast(color(theme, "--workspace-" + text), color(theme, "--workspace-" + surface)) < 4.5);
    expect(weak).toEqual([]);
    expect(contrast(color(theme, "--primary-foreground"), color(theme, "--primary"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps status and Git colors visible on content", () => {
    const names = ["destructive", "status-success", "status-warning", "agent-working", "agent-question", "ai-action-accent", "git-decoration-added", "git-decoration-modified", "git-decoration-deleted", "git-decoration-renamed", "git-decoration-untracked"];
    const minimum = "--hue-red" in theme ? 4.5 : 3;
    expect(names.filter((name) => contrast(color(theme, "--" + name), color(theme, "--workspace-body")) < minimum)).toEqual([]);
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
