import { expect, it } from "vitest";
import { formatNotes } from "./review";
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
