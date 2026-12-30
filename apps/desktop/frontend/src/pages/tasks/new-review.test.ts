import { expect, it } from "vitest";
import { defaultTemplate, startingBase, suggestedText, type Comparison } from "./new-review";

const comparison = (...messages: string[]): Comparison => ({
  commits: messages.map((message, index) => ({ sha: String(index), message, author: "", date: "" })),
  total: messages.length,
  files: 1,
});

it("starts from the branch the workspace was created from", () => {
  expect(startingBase("origin/release/18", "main", "fix")).toBe("release/18");
  expect(startingBase("a".repeat(40), "develop", "fix")).toBe("develop");
  expect(startingBase("", "main", "main")).toBe("");
});

it("suggests a title and a description", () => {
  expect(suggestedText(comparison("Fix login\n\nKeep the session"), undefined)).toEqual({ title: "Fix login", body: "Keep the session" });
  expect(suggestedText(comparison("Polish", "Add login\n\nBody"), undefined)).toEqual({ title: "Add login", body: "" });
  expect(suggestedText(comparison("Fix login\n\nBody"), { file: "a", name: "Default", body: "## Why" }).body).toBe("## Why");
  expect(suggestedText(undefined, undefined)).toEqual({ title: "", body: "" });
});

it("applies the default template", () => {
  const templates = [{ file: "a", name: "Hotfix" }, { file: "b", name: "Default" }];
  expect(defaultTemplate(templates)?.file).toBe("b");
  expect(defaultTemplate([templates[0]])?.file).toBe("a");
  expect(defaultTemplate([templates[0], { file: "c", name: "Feature" }])).toBeUndefined();
});
