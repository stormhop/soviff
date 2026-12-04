import { expect, it } from "vitest";
import { treeRows, formatNotes } from "./review";
it("keeps collapsed directory entries and sorted visible files", () => {
  expect(
    treeRows(["src/b", "a", "src/a", "src/sub/c"], new Set(["src/sub"])).map(
      (r) => [r.path, r.depth],
    ),
  ).toEqual([
    ["a", 0],
    ["src", 0],
    ["src/a", 1],
    ["src/b", 1],
    ["src/sub", 1],
  ]);
});
it("batches unresolved notes with the selected side, line range and anchored text", () => {
  const note = {
    id: "1",
    path: "src/a",
    side: "modified",
    start: 2,
    end: 3,
    text: "a\nb",
    body: "why?",
    outdated: false,
    status: "open",
  };
  expect(
    formatNotes([note, { ...note, status: "resolved", body: "hidden" }]),
  ).toEqual("### src/a · modified · 2–3\n\n> a\n> b\n\nwhy?");
});
