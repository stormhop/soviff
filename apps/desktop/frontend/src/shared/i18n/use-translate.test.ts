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
