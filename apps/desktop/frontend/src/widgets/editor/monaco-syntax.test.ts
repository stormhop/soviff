import catppuccinMocha from "@shikijs/themes/catppuccin-mocha";
import darkPlus from "@shikijs/themes/dark-plus";
import lightPlus from "@shikijs/themes/light-plus";
import type * as Monaco from "monaco-editor";
import { describe, expect, it, vi } from "vitest";
import {
  SEMANTIC_TOKEN_TYPES,
  encodeSemanticTokens,
  mapScopesToTokenType,
} from "./monaco-semantic-legend";
import { detectMonacoLanguage, registerSemanticSyntaxOverlay, resolveShikiLanguage } from "./monaco-syntax";
import { loadCodeTheme } from "../../shared/highlight/themes";
import { buildMonacoThemeData, compileTextMateRules } from "./monaco-theme";
import { editorTypography } from "./typography";

it("keeps file and diff metrics consistent across previews and custom fonts", () => {
  const settings = { codeFontSize: 14, editorFont: "Menlo", terminalFont: "Monaco" };
  expect(editorTypography(settings, "editor")).toMatchObject({ fontSize: 14, lineHeight: 21 });
  expect(editorTypography(settings, "diff")).toMatchObject({ fontSize: 13.5, lineHeight: 20 });
  expect(editorTypography({ ...settings, codeFontSize: 16, editorFont: " " }, "diff"))
    .toMatchObject({ fontFamily: expect.stringMatching(/^Monaco,/), fontSize: 15.5, lineHeight: 23 });
});

describe("monaco-semantic-legend", () => {
  it("maps innermost matching TextMate scope prefixes to semantic legend indices", () => {
    const jsonKeyType = mapScopesToTokenType([
      "source.json",
      "meta.structure.dictionary.json",
      "string.json",
      "support.type.property-name.json",
      "punctuation.support.type.property-name.begin.json",
    ]);
    expect(SEMANTIC_TOKEN_TYPES[jsonKeyType]).toBe("support.type.property-name.json");

    const jsonStringType = mapScopesToTokenType([
      "source.json",
      "meta.structure.dictionary.value.json",
      "string.quoted.double.json",
      "punctuation.definition.string.begin.json",
    ]);
    expect(SEMANTIC_TOKEN_TYPES[jsonStringType]).toBe("string");

    const jsonBoolType = mapScopesToTokenType([
      "source.json",
      "meta.structure.dictionary.value.json",
      "constant.language.json",
    ]);
    expect(SEMANTIC_TOKEN_TYPES[jsonBoolType]).toBe("constant.language.json");

    const tsxImportType = mapScopesToTokenType([
      "source.tsx",
      "meta.import.tsx",
      "keyword.control.import.tsx",
    ]);
    expect(SEMANTIC_TOKEN_TYPES[tsxImportType]).toBe("keyword.control");

    const tsxFunctionType = mapScopesToTokenType([
      "source.tsx",
      "meta.function.tsx",
      "meta.definition.function.tsx",
      "entity.name.function.tsx",
    ]);
    expect(SEMANTIC_TOKEN_TYPES[tsxFunctionType]).toBe("entity.name.function");

    expect(mapScopesToTokenType(["source.json"])).toBe(-1);
  });

  it("encodes sorted relative tuples and drops empty or overlapping spans", () => {
    const keywordIdx = SEMANTIC_TOKEN_TYPES.indexOf("keyword.control");
    const stringIdx = SEMANTIC_TOKEN_TYPES.indexOf("string");
    const numIdx = SEMANTIC_TOKEN_TYPES.indexOf("constant.numeric");

    const encoded = encodeSemanticTokens([
      {
        line: 3,
        tokens: [
          { start: 10, length: 4, type: stringIdx },
          { start: 2, length: 5, type: keywordIdx },
          { start: 4, length: 3, type: numIdx },
          { start: 8, length: 0, type: numIdx },
        ],
      },
      {
        line: 1,
        tokens: [{ start: 4, length: 6, type: keywordIdx }],
      },
    ]);

    expect(Array.from(encoded)).toEqual([
      1, 4, 6, keywordIdx, 0,
      2, 2, 5, keywordIdx, 0,
      0, 8, 4, stringIdx, 0,
    ]);
  });
});

describe("monaco-theme", () => {
  const surface = {
    bg: "#111111",
    fg: "#eeeeee",
    hint: "#999999",
    card: "#1a1a1a",
    border: "#333333",
    accent: "#252525",
    added: "#77ba94",
    removed: "#e08585",
  };

  it("compiles dark-plus rules preserving overrides and TextMate tokens", () => {
    const rules = compileTextMateRules(darkPlus.tokenColors ?? []);
    const byToken = new Map(rules.map((r) => [r.token, r]));
    expect(byToken.get("keyword.control")?.foreground).toBe("C586C0");
    expect(byToken.get("support.type.property-name")?.foreground).toBe("9cdcfe");
    expect(byToken.get("string")?.foreground).toBe("ce9178");
    expect(byToken.get("keyword.flow")?.foreground).toBe("C586C0");
  });

  it("distinguishes json keys in light-plus", () => {
    const rules = compileTextMateRules(lightPlus.tokenColors ?? []);
    const byToken = new Map(rules.map((r) => [r.token, r]));
    expect(byToken.get("support.type.property-name.json")?.foreground).toBe("0451a5");
    expect(byToken.get("support.type.property-name")?.foreground).toBe("e50000");
    expect(byToken.get("string.key.json")?.foreground).toBe("0451a5");
  });

  it("compiles catppuccin-mocha rules and resolves fallbacks", () => {
    const rules = compileTextMateRules(catppuccinMocha.tokenColors ?? []);
    const byToken = new Map(rules.map((r) => [r.token, r]));
    expect(byToken.get("support.type.property-name.json")?.foreground).toBe("89b4fa");
    expect(byToken.get("support.type.property-name")?.foreground).toBe("89b4fa");
    expect(byToken.get("string")?.foreground).toBe("a6e3a1");
    expect(byToken.get("constant.language")?.foreground).toBe("f38ba8");
    expect(byToken.get("constant.language.json")?.foreground).toBe("fab387");
  });

  it("builds theme data with variant base and chrome colors", () => {
    const light = buildMonacoThemeData("light", surface);
    const dark = buildMonacoThemeData("dark", surface);
    const mocha = buildMonacoThemeData("catppuccin-mocha", surface);

    expect(light.base).toBe("vs");
    expect(dark.base).toBe("vs-dark");
    expect(mocha.base).toBe("vs-dark");
    for (const { colors } of [light, dark, mocha]) {
      expect(colors["editor.background"]).toBe(surface.bg);
      expect(colors["editorGutter.background"]).toBe(surface.bg);
      expect(colors["minimap.background"]).toBe(surface.bg);
      expect(colors["editor.foreground"]).toBe(surface.fg);
      expect(colors["editorLineNumber.foreground"]).toBe(surface.hint);
      expect(colors["menu.background"]).toBe(surface.card);
    }
    expect(dark.colors["diffEditor.insertedLineBackground"]).toBeTruthy();
    expect(mocha.colors["diffEditorOverview.removedForeground"]).toBe(surface.removed + "aa");
  });

  it("builds other themes from their own surfaces", async () => {
    const latte = buildMonacoThemeData("catppuccin-latte", surface, "light", await loadCodeTheme("catppuccin-latte"));
    const nord = buildMonacoThemeData("nord", surface, "dark", await loadCodeTheme("nord"));
    expect(latte.base).toBe("vs");
    expect(nord.base).toBe("vs-dark");
    expect(nord.colors["editor.selectionBackground"]).toBe(surface.accent);
    expect(nord.colors["editorIndentGuide.background1"]).toBe(surface.border);
    expect(nord.rules.find((rule) => rule.token === "string")?.foreground?.toLowerCase()).toBe("a3be8c");
  });

  it("uses the Mocha terminal palette for both early syntax and semantic highlights", () => {
    const { rules, colors } = buildMonacoThemeData("catppuccin-mocha", surface);
    const byToken = new Map(rules.map((rule) => [rule.token, rule]));
    const syntax = (scope: string, value: string) =>
      byToken.get(SEMANTIC_TOKEN_TYPES[mapScopesToTokenType(["source.ts", scope], value)]);
    const alias = "variable.other.readwrite.alias.ts";
    expect(syntax(alias, "AuthModel")).toMatchObject({ foreground: "f9e2af", fontStyle: "" });
    expect(syntax(alias, "sign")?.foreground).toBe("9cdcfe");
    expect(syntax(alias, "AUTH_PROVIDERS")?.foreground).toBe("4fc1ff");
    expect(syntax("variable.other.constant.ts", "secret")?.foreground).toBe("9cdcfe");
    expect(syntax("storage.type.ts", "const")?.foreground).toBe("f5c2e7");
    expect(syntax("entity.name.function.ts", "sign")).toMatchObject({ foreground: "89b4fa", fontStyle: "" });
    expect(byToken.get("type.identifier")?.foreground).toBe(syntax(alias, "AuthModel")?.foreground);
    expect(byToken.get("keyword")?.foreground).toBe(syntax("keyword.control.import.ts", "import")?.foreground);
    expect(colors["diffEditor.insertedLineBackground"]).toBe(surface.added + "24");
    expect(colors["diffEditor.removedLineBackground"]).toBe(surface.removed + "24");
    expect(colors["diffEditorGutter.insertedLineBackground"]).toBe("#00000000");
    expect(colors["diffEditorGutter.removedLineBackground"]).toBe("#00000000");
  });
});

describe("monaco-syntax language resolution", () => {
  it("maps paths to Monaco language IDs and Shiki worker grammars", () => {
    const cases: Array<[string, string, string]> = [
      ["apps/gateway/test/jwt-file.json", "json", "json"],
      ["apps/desktop/frontend/tsconfig.json", "json", "jsonc"],
      ["apps/desktop/frontend/src/App.tsx", "typescript", "tsx"],
      ["deploy/Dockerfile.prod", "dockerfile", "docker"],
      ["Makefile", "makefile", "make"],
      ["Cargo.toml", "toml", "toml"],
      [".env.local", "dotenv", "ini"],
    ];

    for (const [path, expectedMonaco, expectedShiki] of cases) {
      const monacoLang = detectMonacoLanguage(path);
      expect(monacoLang).toBe(expectedMonaco);
      expect(resolveShikiLanguage(monacoLang ?? "plaintext", path)).toBe(expectedShiki);
    }
  });
});

it("resends the text on the first visible range after evicting an idle model", async () => {
  const active = new Set<number>();
  const messages: { type: string; session: number; code?: string }[] = [];
  class TokenWorker {
    onmessage!: (event: { data: { id: number; session: number; data: Uint32Array | null } }) => void;
    postMessage(message: { type: string; session: number; id: number; code?: string; startLine?: number }) {
      messages.push(message);
      const { id, session, code } = message;
      if (message.type === "close") {
        active.delete(session);
        return;
      }
      if (code !== undefined) active.add(session);
      const data = active.has(session) ? new Uint32Array([message.startLine ?? 0, 0, 1, 0, 0]) : null;
      this.onmessage({ data: { id, session, data } });
    }
    terminate() {
      active.clear();
    }
  }
  vi.useFakeTimers();
  vi.stubGlobal("Worker", TokenWorker);
  try {
    let provider!: Monaco.languages.DocumentRangeSemanticTokensProvider;
    registerSemanticSyntaxOverlay({
      languages: {
        registerDocumentRangeSemanticTokensProvider: (_languages, value) => {
          provider = value;
          return { dispose() {} };
        },
      },
    } as typeof Monaco);
    const models = Array.from({ length: 17 }, (_, index) => ({
      uri: { path: "file-" + index + ".ts" },
      getValue: () => "const index = " + index,
      getVersionId: () => 1,
      getLanguageId: () => "typescript",
      getLineCount: () => 1,
      getValueLength: () => 16,
      isDisposed: () => false,
      onWillDispose: () => ({ dispose() {} }),
      onDidChangeLanguage: () => ({ dispose() {} }),
    } as unknown as Monaco.editor.ITextModel));
    const read = (index: number) => provider.provideDocumentRangeSemanticTokens(
      models[index],
      { startLineNumber: 1, endLineNumber: 1 } as Monaco.Range,
      { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) },
    );
    for (let index = 0; index < 16; index++) await read(index);
    await read(0);
    expect(messages.at(-1)?.code).toBeUndefined();
    await read(16);
    expect(active.size).toBe(16);
    expect(messages.at(-2)).toMatchObject({ type: "close", session: 2 });
    expect(await read(1)).not.toBeNull();
    expect(messages.at(-1)?.code).toBe("const index = 1");
    const big = {
      ...models[0],
      getValueLength: () => 3_900_000,
      getLineCount: () => 90_000,
      getValue: () => { throw new Error("Read the entire model"); },
      getLineMaxColumn: () => 41,
      getValueLengthInRange: () => 80 * 41,
      getValueInRange: (r: Monaco.IRange) => {
        expect(r.startLineNumber).toBe(89_921);
        expect(r.endLineNumber).toBe(90_000);
        return "visible block";
      },
    } as Monaco.editor.ITextModel;
    const tokens = await provider.provideDocumentRangeSemanticTokens(big,
      { startLineNumber: 89_981, endLineNumber: 90_000 } as Monaco.Range,
      { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) },
    );
    expect(tokens?.data[0]).toBe(89_980);
    expect(messages.at(-1)).toMatchObject({ startLine: 60, endLine: 80, code: "visible block" });
    vi.runAllTimers();
    expect(active.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
