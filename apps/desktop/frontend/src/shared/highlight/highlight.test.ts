import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { detectLanguageFromPath, normalizeLanguage } from "./languages";
import { tokenizeWithShiki } from "./engine";
import { renderHighlightTokensWithRange } from "./render";

describe("highlight language detection", () => {
  it("normalizes aliases and fence classes", () => {
    expect(normalizeLanguage("language-ts")).toBe("typescript");
    expect(normalizeLanguage("golang")).toBe("go");
    expect(normalizeLanguage("sh")).toBe("bash");
    expect(normalizeLanguage("yml")).toBe("yaml");
    expect(normalizeLanguage("Dockerfile")).toBe("docker");
    expect(normalizeLanguage("unknown-lang")).toBe("text");
    expect(normalizeLanguage("")).toBe("text");
  });

  it("detects languages from file paths", () => {
    expect(detectLanguageFromPath("src/app/App.tsx")).toBe("tsx");
    expect(detectLanguageFromPath("apps/desktop/main.go")).toBe("go");
    expect(detectLanguageFromPath("Makefile")).toBe("make");
    expect(detectLanguageFromPath("deploy/Dockerfile.prod")).toBe("docker");
    expect(detectLanguageFromPath("tsconfig.json")).toBe("jsonc");
    expect(detectLanguageFromPath(".env.local")).toBe("ini");
    expect(detectLanguageFromPath("LICENSE")).toBe("text");
  });
});

describe("shiki tokenization", () => {
  it.each([
    ["build.gradle", "groovy", "def name = 'demo'"],
    ["styles.less", "less", "@width: 10px;"],
    ["CMakeLists.txt", "cmake", "project(Demo)"],
    ["Page.astro", "astro", "<h1>{title}</h1>"],
    ["records.jsonl", "json", '{"count": 3}'],
  ])("highlights %s with its actual grammar", async (file, lang, code) => {
    expect(detectLanguageFromPath(file)).toBe(lang);
    const [tokens] = await tokenizeWithShiki(code, lang);
    expect(tokens.map((token) => token.content).join("")).toBe(code);
    expect(new Set(tokens.map((token) => token.dark)).size).toBeGreaterThan(1);
    expect(new Set(tokens.map((token) => token.light)).size).toBeGreaterThan(1);
  });

  it("prepares TypeScript colors for the picked light and dark themes in one pass", async () => {
    const lines = await tokenizeWithShiki('const msg: string = "hello";', "ts");
    expect(lines).toHaveLength(1);
    const joined = lines[0].map((tok) => tok.content).join("");
    expect(joined).toBe('const msg: string = "hello";');
    const kw = lines[0].find((tok) => tok.content === "const");
    expect(kw?.dark?.toLowerCase()).toBe("#569cd6");
    expect(kw?.light?.toLowerCase()).toBe("#0000ff");

    const picked = await tokenizeWithShiki('const msg: string = "hello";', "ts", { light: "github-light", dark: "catppuccin-mocha" });
    const pickedKeyword = picked[0].find((tok) => tok.content === "const");
    expect(pickedKeyword?.dark?.toLowerCase()).toBe("#f5c2e7");
    expect(pickedKeyword?.light?.toLowerCase()).toBe("#cf222e");
  });

  it("preserves multiline grammar state across lines", async () => {
    const lines = await tokenizeWithShiki("/* line one\nline two */\nconst x = 1;", "ts");
    expect(lines).toHaveLength(3);
    const commentLine1 = lines[0][0];
    const commentLine2 = lines[1][0];
    expect(commentLine2.dark).toBe(commentLine1.dark);
    expect(commentLine2.light).toBe(commentLine1.light);
  });

  it("falls back to plain lines for text", async () => {
    const lines = await tokenizeWithShiki("hello\nworld", "text");
    expect(lines).toEqual([[{ content: "hello" }], [{ content: "world" }]]);
  });
});

describe("intraline token slicing", () => {
  it("splits tokens cleanly across intraline highlight boundaries", () => {
    const tokens = [
      { content: "const ", dark: "#ff7b72", light: "#cf222e" },
      { content: "enabled", dark: "#79c0ff", light: "#0550ae" },
      { content: " = true;", dark: "#c9d1d9", light: "#24292f" },
    ];
    const html = renderToStaticMarkup(
      renderHighlightTokensWithRange(tokens, "const enabled = true;", "x-add", [8, 17]),
    );
    expect(html).toContain('<span class="x-add">');
    expect(html).toContain("--shiki-dark:#79c0ff");
    expect(html).toContain("bled</span>");
    expect(html.replace(/<[^>]+>/g, "")).toBe("const enabled = true;");
  });
});
