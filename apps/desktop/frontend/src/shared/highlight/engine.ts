import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createSyntaxEngine } from "./regex-engine";
import { loadCodeTheme } from "./themes";
import { normalizeLanguage } from "./languages";
import { LANG_LOADERS } from "./loaders";
import type { CodeThemePair, HighlightLine } from "./types";

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadingLangs = new Map<string, Promise<void>>();

function plainLines(code: string): HighlightLine[] {
  return code.split("\n").map((line) => (line ? [{ content: line }] : []));
}

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [],
      langs: [],
      engine: createSyntaxEngine(),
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

export async function tokenizeWithShiki(
  code: string,
  rawLang: string,
  themes: CodeThemePair = { light: "light", dark: "dark" },
): Promise<HighlightLine[]> {
  if (!code) return [[]];
  const lang = normalizeLanguage(rawLang);
  if (lang === "text") return plainLines(code);
  try {
    const highlighter = await getHighlighter();
    const ready = await ensureLanguage(highlighter, lang);
    if (!ready) return plainLines(code);
    const [light, dark] = await Promise.all([loadCodeTheme(themes.light), loadCodeTheme(themes.dark)]);
    await highlighter.loadTheme(light, dark);
    const result = highlighter.codeToTokens(code, {
      lang,
      themes: {
        dark: dark.name,
        light: light.name,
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
          fontStyle: tok.fontStyle || undefined,
        };
      }),
    );
  } catch {
    return plainLines(code);
  }
}
