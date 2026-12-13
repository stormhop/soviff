import { describe, expect, it } from "vitest";
import { diffLines } from "./ReviewDiff";
import { threadLocation } from "./ReviewDiscussion";

describe("review patches", () => {
  it("tracks both sides across hunks and ignores metadata", () => {
    const rows = diffLines(
      "@@ -3,2 +5,3 @@\n before\n-old\n+one\n+two\n\\ No newline at end of file\n@@ -12 +17 @@\n tail",
    );
    expect(rows.map((r) => [r.old, r.next])).toEqual([
      [null, null],
      [3, 5],
      [4, null],
      [null, 6],
      [null, 7],
      [null, null],
      [null, null],
      [12, 17],
    ]);
  });
});

describe("discussion locations", () => {
  const thread = { id: "a", path: "worker.go", text: "hello", context: "" };
  it("distinguishes general comments from file comments and real line numbers", () => {
    expect(threadLocation({ ...thread, path: "", context: "Old line 0" })).toEqual({
      line: undefined,
      snippet: "",
    });
    expect(threadLocation({ ...thread, context: "Line 0" })).toEqual({ line: undefined, snippet: "" });
    expect(threadLocation({ ...thread, context: "Old line 14" }).line).toBe(-14);
    expect(threadLocation({ ...thread, context: "Line 16" }).line).toBe(16);
  });
  it("keeps the GitHub snippet separate from the signed location", () => {
    const snippet = "@@ -7 +8 @@\n-old\n+new";
    expect(threadLocation({ ...thread, context: snippet, line: -7 })).toEqual({ line: -7, snippet });
  });
});
