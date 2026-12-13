import { describe, expect, it } from "vitest";
import { previewLines } from "./preview-lines";

describe("combined diff previews", () => {
  it("uses the editor's line ranges for multiple changes and preserves the final newline", () => {
    const middle = ["one", "two", "three", "four", "five"];
    const blocks = previewLines(
      ["old", ...middle, "before", ""].join("\r\n"),
      ["new", ...middle, "after", ""].join("\n"),
      false,
    );
    expect(blocks).toMatchObject([
      { kind: "changed", left: 1, right: 1, original: "old", modified: "new" },
      { kind: "same", removed: 5, added: 5 },
      { kind: "changed", left: 7, right: 7, original: "before", modified: "after" },
      { kind: "same", left: 8, right: 8, added: 1, modified: "" },
    ]);
  });

  it("keeps the correct line numbers on both sides of an insertion", () => {
    expect(previewLines("one\r\n", "one\r\ntwo\r\n", false)).toMatchObject([
      { kind: "same", left: 1, right: 1 },
      { kind: "changed", removed: 0, added: 1, modified: "two" },
      { kind: "same", left: 2, right: 3 },
    ]);
  });

  it("folds only long unchanged regions with three context lines around each change", () => {
    const lines = Array.from({ length: 60 }, (_, i) => String(i));
    const updated = [...lines];
    updated[9] = "first";
    updated[50] = "last";
    const original = lines.join("\n");
    const modified = updated.join("\n");
    const blocks = previewLines(original, modified, true);
    expect(blocks?.filter((b) => b.kind === "fold").map((b) => [b.left, b.removed])).toEqual([
      [1, 6],
      [14, 34],
      [55, 6],
    ]);
    expect(previewLines(original, modified, false)?.some((b) => b.kind === "fold")).toBe(false);
    expect(previewLines(original, original, true)).toMatchObject([{ kind: "same", added: 60 }]);
  });
});
