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
