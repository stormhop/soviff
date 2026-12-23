import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("highlights selected text everywhere without repainting its color", () => {
  const css = readFileSync(resolve("src/app/styles/main.css"), "utf8");
  const rules = [...css.matchAll(/([^{}]*)::selection\s*\{([^}]*)\}/g)];
  expect(rules).toHaveLength(1);
  expect(rules[0][1].trim()).toBe("");
  expect(rules[0][2]).toContain("background-color:");
  expect(rules[0][2]).not.toMatch(/(^|[\s;])color:/);
});
