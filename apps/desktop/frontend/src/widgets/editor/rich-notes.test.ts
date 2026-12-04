import { describe, expect, it } from "vitest";
import { sourceRanges } from "./RichNotes";

describe("rich note source ranges", () => {
  const source = "# Guide\n\nIntro text.\n\n* first\n* second\n  continued\n\nEnd.\n";
  it("maps each list item to its own source lines", () => {
    expect(sourceRanges(source, true)).toEqual([
      { start: 1, end: 1 },
      { start: 3, end: 3 },
      { start: 5, end: 5 },
      { start: 6, end: 7 },
      { start: 9, end: 9 },
    ]);
  });
  it("can keep a list as one block", () => {
    expect(sourceRanges(source, false)[2]).toEqual({ start: 5, end: 7 });
  });
});
