import { expect, it } from "vitest";
import { formatNotes, originalNotePosition } from "./review";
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

it("places original notes after removed blocks and accounts for earlier insertions in unified view", () => {
  const change = (a: number, b: number, c: number, d: number) => ({
    originalStartLineNumber: a, originalEndLineNumber: b,
    modifiedStartLineNumber: c, modifiedEndLineNumber: d,
    charChanges: undefined,
  });
  const changes = [change(1, 2, 0, 0), change(4, 0, 3, 5), change(6, 8, 7, 7)];
  expect([1, 2, 3, 4, 5, 6, 8, 9].map((line) => originalNotePosition(line, changes)))
    .toEqual([0, 0, 1, 2, 6, 6, 6, 8]);
});
