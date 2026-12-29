import messages from "./ru.json";
import { resolveLanguage } from "./language";
import { expect, it } from "vitest";
import { t } from "./use-translate";

it("interpolates values and preserves unknown placeholders", () => {
  expect(t("label", "{{name}}: {{missing}}", { name: "main" })).toBe("main: {{missing}}");
});
it("selects the singular only for one item", () => {
  for (const count of [0, 1, 2]) {
    expect(t("items", "{{count}} files", { count, defaultValue_one: "{{count}} file" }))
      .toBe(count === 1 ? "1 file" : count + " files");
  }
});

it("uses the first supported system language and respects explicit overrides", () => {
  expect(resolveLanguage("system", ["fr-FR", "ru-RU", "en"])).toBe("ru");
  expect(resolveLanguage("system", ["en-GB", "ru"])).toBe("en");
  expect(resolveLanguage("system", ["de-DE"])).toBe("en");
  expect(resolveLanguage("en", ["ru-RU"])).toBe("en");
  expect(resolveLanguage("ru", ["en-US"])).toBe("ru");
});

it("keeps all interpolation parameters in the Russian catalog", () => {
  const slots = (text: string) => text.match(/{{\w+}}/g)?.sort() ?? [];
  for (const [source, translation] of Object.entries(messages)) {
    if (source.includes("{{")) expect(slots(translation), source).toEqual(slots(source));
  }
});

it("translates every toast", () => {
  const sources = import.meta.glob(["../../**/*.{ts,tsx}", "!../../**/*.test.{ts,tsx}"], {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>;
  const plain = Object.entries(sources).filter(([, text]) => /\btoast(\.\w+)?\(\s*["`]/.test(text)).map(([file]) => file);
  expect(plain).toEqual([]);
});

it("translates every literal interface string", () => {
  const sources = import.meta.glob(["../../**/*.{ts,tsx}", "!../../**/*.test.{ts,tsx}"], {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>;
  expect(Object.keys(sources).length).toBeGreaterThan(100);
  const catalog = messages as Record<string, string>;
  const missing = new Set<string>();
  for (const [file, text] of Object.entries(sources)) {
    for (const match of text.matchAll(/\bmsg\(\s*"((?:[^"\\]|\\.)+)"/g)) {
      const key = JSON.parse(`"${match[1]}"`) as string;
      if (!(key in catalog) && !(`${key}_one` in catalog)) missing.add(`${file}: ${key}`);
    }
    for (const match of text.matchAll(/\bmsg\(([^()"]*\?[^()]*)\)/g)) {
      for (const [, source] of match[1].matchAll(/[?:]\s*"((?:[^"\\]|\\.)+)"/g)) {
        const key = JSON.parse(`"${source}"`) as string;
        if (!(key in catalog) && !(`${key}_one` in catalog)) missing.add(`${file}: ${key}`);
      }
    }
  }
  expect([...missing]).toEqual([]);
});

it("translates every keyed string", () => {
  const sources = import.meta.glob(["../../**/*.{ts,tsx}", "!../../**/*.test.{ts,tsx}"], {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>;
  const known = (key: string) => key in messages || key + "_many" in messages;
  const missing = Object.values(sources).flatMap((text) =>
    [...text.matchAll(/\bt\(\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")/g)]
      .map((match) => [JSON.parse(match[1]) as string, JSON.parse(match[2]) as string])
      .filter(([key, source]) => !known(key) && !known(source))
      .map(([key]) => key));
  expect(missing).toEqual([]);
});

it("keeps GitHub and GitLab review controls independent of the app language", () => {
  const sources = import.meta.glob([
    "../../pages/tasks/gitlab/*.{ts,tsx}", "../../pages/tasks/review/*.{ts,tsx}", "../../pages/tasks/issue/*.{ts,tsx}",
    "../../pages/tasks/{ReviewComment,ReviewDiscussion,IssueList,CreateReview,ReviewInbox,PaginationBar}.tsx",
    "!../../**/*.test.{ts,tsx}",
  ], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  expect(Object.keys(sources).length).toBeGreaterThan(20);
  for (const [file, text] of Object.entries(sources)) {
    expect(text, file).not.toMatch(/import\s*\{[^}]*(?:\bmsg\b|\bt\b|\buseTranslate\b)[^}]*\}\s*from\s*"[^"]*i18n\/use-translate"/);
    expect(text, file).not.toMatch(/formatRelativeDate\([^,()]+\)/);
  }
});
