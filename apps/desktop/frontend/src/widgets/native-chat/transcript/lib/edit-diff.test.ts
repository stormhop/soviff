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

  it("keeps content that looks like file headers inside a hunk", () => {
    const lines = parseEditDiff("@@ -7,2 +9,2 @@\n--- old text\n+++ new text\n next");
    expect(lines.map(editLineNumber)).toEqual([7, 9, 10]);
    expect(lines[2]).toMatchObject({ oldLineNumber: 8, newLineNumber: 10 });
  });

  it("hides the headers of every file in a combined patch", () => {
    const git = parseEditDiff("diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/c.ts b/c.ts\nindex 3..4 100644\n--- a/c.ts\n+++ b/c.ts\n@@ -5 +5 @@\n-c\n+d");
    const plain = parseEditDiff("--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n--- a/c.ts\n+++ b/c.ts\n@@ -5 +5 @@\n-c\n+d");
    for (const lines of [git, plain]) {
      expect(lines.map((line) => line.kind)).toEqual(["del", "add", "gap", "del", "add"]);
      expect(lines.map(editLineNumber)).toEqual([1, 1, undefined, 5, 5]);
    }
  });

  it("invents no line numbers for a bare patch", () => {
    const lines = parseEditDiff("-function norm(q) { return q.trim(); }\n+export const normalize = (q: string) => q.trim();");
    expect(lines.map((line) => line.kind)).toEqual(["del", "add"]);
    expect(editGutterChars(lines)).toBe(0);
  });
});
