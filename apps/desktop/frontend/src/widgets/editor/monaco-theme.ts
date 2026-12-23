import type * as monaco from "monaco-editor";
import type { AppTheme } from "../../shared/lib/app-themes";
import { codeThemes, isBundledTheme, type CodeTheme } from "../../shared/highlight/themes";
import { SEMANTIC_TOKEN_TYPES } from "./monaco-semantic-legend";

export type ThemeVariant = AppTheme;

export type ThemeSurface = {
  bg: string;
  fg: string;
  hint: string;
  card: string;
  border: string;
  accent: string;
  hover?: string;
  outline?: string;
};

export type TextMateTokenColor = {
  scope?: string | string[];
  settings?: {
    foreground?: string;
    fontStyle?: string;
  };
};

type TokenStyle = {
  foreground?: string;
  fontStyle?: string;
};

const EXPLICIT_FALLBACKS: Record<string, readonly string[]> = {
  "support.type.property-name": [
    "support.type.property-name.json",
    "support.type.property-name.css",
    "meta.property.object",
    "variable",
  ],
  "constant.language": ["constant.language.boolean", "constant.language.json", "constant.numeric"],
  "meta.decorator": ["entity.name.function", "support.function"],
  "markup.heading": ["heading.1.markdown", "markup.heading.markdown", "markup.heading.setext.1.markdown", "entity.name.section", "keyword"],
  "markup.inline.raw": ["markup.inline.raw.string.markdown", "markup.inline.raw.markdown", "string"],
  "markup.quote": ["punctuation.definition.quote.begin.markdown", "comment"],
  "markup.underline.link": ["string.other.link.title.markdown", "string"],
  "support.class.component": ["support.class", "entity.name.type"],
  "support.type.primitive": ["support.type", "entity.name.type"],
  "support.constant": ["constant.language", "variable.other.constant", "support.type"],
};

const MONARCH_SCOPE_MAP: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["comment", ["comment"]],
  ["comment.doc", ["comment.block.documentation", "comment"]],
  ["string", ["string"]],
  ["string.escape", ["constant.character.escape"]],
  ["string.key.json", ["support.type.property-name.json", "support.type.property-name"]],
  ["string.value.json", ["string"]],
  ["regexp", ["string.regexp", "constant.regexp"]],
  ["number", ["constant.numeric"]],
  ["number.hex", ["constant.numeric"]],
  ["number.float", ["constant.numeric"]],
  ["constant", ["constant.language", "variable.other.constant"]],
  ["keyword", ["keyword"]],
  ["keyword.flow", ["keyword.control"]],
  ["keyword.json", ["constant.language.json", "constant.language"]],
  ["type", ["entity.name.type", "support.type"]],
  ["type.identifier", ["entity.name.type", "support.type"]],
  ["function", ["entity.name.function", "support.function"]],
  ["variable", ["variable"]],
  ["identifier", ["variable"]],
  ["variable.parameter", ["variable.parameter", "variable"]],
  ["variable.predefined", ["variable.language"]],
  ["tag", ["entity.name.tag"]],
  ["metatag", ["entity.name.tag"]],
  ["attribute.name", ["entity.other.attribute-name"]],
  ["attribute.value", ["string"]],
  ["annotation", ["entity.name.function", "meta.decorator"]],
  ["delimiter.html", ["punctuation.definition.tag"]],
  ["operator", ["keyword.operator"]],
  ["invalid", ["invalid"]],
  ["emphasis", ["markup.italic", "emphasis"]],
  ["strong", ["markup.bold", "strong"]],
  ["keyword.heading", ["markup.heading", "header"]],
  ["string.link", ["markup.underline.link", "string"]],
  ["string.raw", ["markup.inline.raw", "string"]],
  ["key", ["support.type.property-name.json", "support.type.property-name"]],
];

function buildRule(token: string, style: TokenStyle): monaco.editor.ITokenThemeRule {
  const rule: monaco.editor.ITokenThemeRule = { token };
  if (style.foreground !== undefined) rule.foreground = style.foreground;
  if (style.fontStyle !== undefined) rule.fontStyle = style.fontStyle;
  return rule;
}

export function compileTextMateRules(
  tokenColors: readonly TextMateTokenColor[],
): monaco.editor.ITokenThemeRule[] {
  const resolved = new Map<string, TokenStyle>();
  for (const item of tokenColors) {
    if (!item.scope || !item.settings) continue;
    const rawFg = item.settings.foreground?.trim();
    const foreground = rawFg ? rawFg.replace(/^#/, "") : undefined;
    const fontStyle = item.settings.fontStyle;
    if (foreground === undefined && fontStyle === undefined) continue;
    const rawScopes = Array.isArray(item.scope) ? item.scope : item.scope.split(",");
    for (const rawScope of rawScopes) {
      const scope = rawScope.trim();
      if (!scope || scope.includes(" ")) continue;
      const next = { ...(resolved.get(scope) ?? {}) };
      if (foreground !== undefined) next.foreground = foreground;
      if (fontStyle !== undefined) next.fontStyle = fontStyle;
      resolved.set(scope, next);
    }
  }

  const lookupPrefix = (scope: string): TokenStyle | undefined => {
    let candidate = scope;
    while (candidate.length > 0) {
      const hit = resolved.get(candidate);
      if (hit) return hit;
      const dot = candidate.lastIndexOf(".");
      if (dot <= 0) break;
      candidate = candidate.slice(0, dot);
    }
    return undefined;
  };

  const resolveWithFallbacks = (scope: string): TokenStyle | undefined => {
    const exact = resolved.get(scope);
    if (exact) return exact;
    const fallbacks = EXPLICIT_FALLBACKS[scope];
    if (fallbacks) {
      for (const alt of fallbacks) {
        const hit = lookupPrefix(alt);
        if (hit) return hit;
      }
    }
    return lookupPrefix(scope);
  };

  for (const baseScope of ["support.type.property-name", "constant.language"] as const) {
    if (!resolved.has(baseScope)) {
      const fallback = resolveWithFallbacks(baseScope);
      if (fallback) resolved.set(baseScope, fallback);
    }
  }

  const emitted = new Map<string, monaco.editor.ITokenThemeRule>();
  for (const [scope, style] of resolved) {
    emitted.set(scope, buildRule(scope, style));
  }

  for (const scope of SEMANTIC_TOKEN_TYPES) {
    if (emitted.has(scope)) continue;
    const style = resolveWithFallbacks(scope);
    if (style) emitted.set(scope, buildRule(scope, style));
  }

  for (const [monarchToken, candidates] of MONARCH_SCOPE_MAP) {
    if (emitted.has(monarchToken)) continue;
    for (const candidate of candidates) {
      const style = resolveWithFallbacks(candidate);
      if (style) {
        emitted.set(monarchToken, buildRule(monarchToken, style));
        break;
      }
    }
  }

  return Array.from(emitted.values());
}

const COMPILED_RULES_CACHE = new Map<ThemeVariant, monaco.editor.ITokenThemeRule[]>();

function getCompiledRules(variant: ThemeVariant, codeTheme: CodeTheme): monaco.editor.ITokenThemeRule[] {
  const cached = COMPILED_RULES_CACHE.get(variant);
  if (cached) return cached;
  const compiled = compileTextMateRules(codeTheme.tokenColors ?? []);
  COMPILED_RULES_CACHE.set(variant, compiled);
  return compiled;
}

export function buildMonacoThemeData(
  variant: ThemeVariant,
  surface: ThemeSurface,
  scheme: "light" | "dark" = variant === "light" ? "light" : "dark",
  codeTheme: CodeTheme = isBundledTheme(variant) ? codeThemes[variant] : codeThemes[scheme],
): monaco.editor.IStandaloneThemeData {
  const menuColors = {
    "menu.background": surface.card,
    "menu.foreground": surface.fg,
    "menu.selectionBackground": surface.accent,
    "menu.selectionForeground": surface.fg,
    "menu.border": surface.border,
    "menu.separatorBackground": surface.border,
  };

  const editorColors: monaco.editor.IColors =
    variant === "catppuccin-mocha"
      ? {
          "editor.lineHighlightBackground": "#343446",
          "editor.selectionBackground": "#585b70",
          "editor.inactiveSelectionBackground": "#585b7080",
          "editorCursor.foreground": "#89b4fa",
          "editorIndentGuide.background1": "#45455b",
          "editorIndentGuide.activeBackground1": "#767994",
          "editorBracketMatch.background": "#585b7055",
          "editorBracketMatch.border": "#89b4fa",
          "diffEditor.insertedLineBackground": "#9bb95533",
          "diffEditor.insertedTextBackground": "#9ccc2c33",
          "diffEditor.removedLineBackground": "#f38ba82b",
          "diffEditor.removedTextBackground": "#f38ba838",
          "diffEditorOverview.insertedForeground": "#9bb95566",
          "diffEditorOverview.removedForeground": "#f38ba8aa",
          "scrollbarSlider.background": "#79797966",
          "scrollbarSlider.hoverBackground": "#6c708688",
          "scrollbarSlider.activeBackground": "#7f849caa",
        }
      : scheme === "dark"
        ? {
            "editor.lineHighlightBackground": "#34312c",
            "editor.selectionBackground": "#40404088",
            "editor.inactiveSelectionBackground": "#40404044",
            "editorCursor.foreground": "#f0f0f0",
            "editorIndentGuide.background1": "#413e37",
            "editorIndentGuide.activeBackground1": "#736f65",
            "editorBracketMatch.background": "#40404066",
            "editorBracketMatch.border": "#a3a3a3",
            "diffEditor.insertedLineBackground": "#22c55e1c",
            "diffEditor.insertedTextBackground": "#22c55e30",
            "diffEditor.removedLineBackground": "#ef444420",
            "diffEditor.removedTextBackground": "#ef444434",
            "diffEditorOverview.insertedForeground": "#22c55eaa",
            "diffEditorOverview.removedForeground": "#ef4444aa",
            "scrollbarSlider.background": "#52525255",
            "scrollbarSlider.hoverBackground": "#73737388",
            "scrollbarSlider.activeBackground": "#a3a3a3aa",
          }
        : {
            "editor.lineHighlightBackground": "#0000000a",
            "editorIndentGuide.background1": "#e6e9ef",
            "editorIndentGuide.activeBackground1": "#ccd0da",
            "diffEditor.insertedLineBackground": "#40a02b1a",
            "diffEditor.insertedTextBackground": "#40a02b2e",
            "diffEditor.removedLineBackground": "#d20f391a",
            "diffEditor.removedTextBackground": "#d20f392e",
            "diffEditorOverview.insertedForeground": "#40a02b99",
            "diffEditorOverview.removedForeground": "#d20f3999",
            "scrollbarSlider.background": "#8c8fa12e",
            "scrollbarSlider.hoverBackground": "#8c8fa155",
            "scrollbarSlider.activeBackground": "#8c8fa177",
          };

  const paletteColors: monaco.editor.IColors =
    variant === "light" || variant === "dark" || variant === "catppuccin-mocha"
      ? {}
      : {
          "editor.lineHighlightBackground": (surface.hover ?? surface.card) + "66",
          "editor.selectionBackground": surface.accent,
          "editor.inactiveSelectionBackground": surface.accent + "80",
          "editorCursor.foreground": surface.fg,
          "editorIndentGuide.background1": surface.border,
          "editorIndentGuide.activeBackground1": surface.hint,
          "editorBracketMatch.background": surface.accent,
          "editorBracketMatch.border": surface.outline ?? surface.hint,
        };

  return {
    base: scheme === "light" ? "vs" : "vs-dark",
    inherit: true,
    rules: [
      ...getCompiledRules(variant, codeTheme),
      { token: "keyword.table", foreground: surface.fg.replace(/^#/, "") },
    ],
    colors: {
      ...menuColors,
      ...editorColors,
      ...paletteColors,
      "editor.background": surface.bg,
      "editorGutter.background": surface.bg,
      "minimap.background": surface.bg,
      "editor.foreground": surface.fg,
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": surface.hint,
      "editorLineNumber.activeForeground": surface.fg,
      "editorWidget.background": surface.card,
      "editorWidget.border": surface.border,
      "editorSuggestWidget.background": surface.card,
      "editorSuggestWidget.selectedBackground": surface.accent,
      "diffEditorGutter.insertedLineBackground": "#00000000",
      "diffEditorGutter.removedLineBackground": "#00000000",
    },
  };
}
