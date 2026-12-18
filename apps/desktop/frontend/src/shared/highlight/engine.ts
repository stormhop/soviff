import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { codeThemes } from "./themes";
import { normalizeLanguage } from "./languages";
import { LANG_LOADERS } from "./loaders";
import type { HighlightLine } from "./types";

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadingLangs = new Map<string, Promise<void>>();

function plainLines(code: string): HighlightLine[] {
  return code.split("\n").map((line) => (line ? [{ content: line }] : []));
}

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: Object.values(codeThemes),
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  }
  return highlighterPromise;
}

async function ensureLanguage(highlighter: HighlighterCore, lang: string): Promise<boolean> {
  if (lang === "text") return false;
  if (highlighter.getLoadedLanguages().includes(lang)) return true;
  const loader = LANG_LOADERS[lang];
  if (!loader) return false;
  let pending = loadingLangs.get(lang);
  if (!pending) {
    pending = loader()
      .then((mod) => highlighter.loadLanguage(mod.default))
      .finally(() => {
        loadingLangs.delete(lang);
      });
    loadingLangs.set(lang, pending);
  }
  await pending;
  return highlighter.getLoadedLanguages().includes(lang);
}

export async function tokenizeWithShiki(code: string, rawLang: string): Promise<HighlightLine[]> {
  if (!code) return [[]];
  const lang = normalizeLanguage(rawLang);
  if (lang === "text") return plainLines(code);
  try {
    const highlighter = await getHighlighter();
    const ready = await ensureLanguage(highlighter, lang);
    if (!ready) return plainLines(code);
    const result = highlighter.codeToTokens(code, {
      lang,
      themes: {
        dark: codeThemes.dark.name,
        light: codeThemes.light.name,
        mocha: codeThemes["catppuccin-mocha"].name,
      },
      defaultColor: false,
    });
    return result.tokens.map((line) =>
      line.map((tok) => {
        const style = typeof tok.htmlStyle === "object" ? tok.htmlStyle : undefined;
        return {
          content: tok.content,
          dark: style?.["--shiki-dark"],
          light: style?.["--shiki-light"],
          mocha: style?.["--shiki-mocha"],
          fontStyle: tok.fontStyle || undefined,
        };
      }),
    );
  } catch {
    return plainLines(code);
  }
}
