import { describe, expect, it } from "vitest";
import { editGutterChars, editLineNumber, parseEditDiff } from "./edit-diff";

describe("parseEditDiff", () => {
  it("numbers lines from hunk headers and marks gaps between hunks", () => {
    const lines = parseEditDiff(
      ["--- a/x.ts", "+++ b/x.ts", "@@ -9,2 +9,2 @@", " keep", "-old", "+new", "@@ -120,1 +120,2 @@", " tail", "+more", ""].join("\n"),
    );
    expect(lines.map((line) => line.kind)).toEqual(["context", "del", "add", "gap", "context", "add"]);
    expect(lines.map(editLineNumber)).toEqual([9, 10, 10, undefined, 120, 121]);
    expect(editGutterChars(lines)).toBe(4);
  });

  it("invents no line numbers for a bare patch", () => {
    const lines = parseEditDiff("-function norm(q) { return q.trim(); }\n+export const normalize = (q: string) => q.trim();");
    expect(lines.map((line) => line.kind)).toEqual(["del", "add"]);
    expect(editGutterChars(lines)).toBe(0);
  });
});
