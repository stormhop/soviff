import { describe, expect, it } from "vitest";
import type { Thread } from "../ReviewDiscussion";
import { changedRange, displayRows, readPatch, reviewRows, type FilePatch, type ReviewRow } from "./diff-rows";

const file = (patch: string, path = "src/a.ts", old = path): FilePatch => ({ path, old, patch, status: "modified" });
const thread = (id: string, path: string, line?: number): Thread => ({ id, path, line, context: "", text: id });
const base = { split: false, collapsed: new Set<string>(), threads: [], drafts: {} };
const shape = (rows: ReviewRow[]) => rows.map((row) => (row.kind === "code" ? "code " + row.rows.length : row.kind));
const patch = "@@ -4,3 +4,4 @@ function load()\n first\n-old value\n+new value\n+extra\n last\n@@ -20 +21 @@\n-gone";

describe("review diff rows", () => {
  it("shows hunk headers and counts changes", () => {
    const read = readPatch(file(patch));
    expect([read.added, read.deleted]).toEqual([2, 2]);
    expect(shape(reviewRows([file(patch)], base))).toEqual(["file", "hunk", "code 5", "hunk", "code 1", "end"]);
  });

  it("pairs removed and added lines side by side", () => {
    expect(displayRows(readPatch(file(patch)), true)).toEqual([
      { hunk: "@@ -4,3 +4,4 @@ function load()" },
      { left: 0, right: 0 },
      { left: 1, right: 2 },
      { left: undefined, right: 3 },
      { left: 4, right: 4 },
      { hunk: "@@ -20 +21 @@" },
      { left: 6, right: undefined },
    ]);
  });

  it.each([false, true])("puts discussions and drafts under their line when split is %s", (split) => {
    const rows = reviewRows([file(patch)], {
      ...base,
      split,
      threads: [thread("new", "src/a.ts", 5), thread("old", "src/a.ts", -20)],
      drafts: { "6:src/a.ts": { path: "src/a.ts", line: 6 } },
    });
    const before = (kind: string, id: string) => {
      const index = rows.findIndex((row) => row.key === kind + ":" + id);
      const code = rows[index - 1];
      if (code.kind !== "code") throw new Error("Expected code before " + id);
      const last = code.rows.at(-1)!;
      return "hunk" in last ? undefined : last;
    };
    expect(before("thread", "new")?.right).toBe(2);
    expect(before("thread", "old")?.left).toBe(6);
    expect(before("draft", "6:src/a.ts")?.right).toBe(3);
  });

  it("keeps discussions outside the visible lines and on renamed files", () => {
    const rows = reviewRows([file(patch, "src/new.ts", "src/a.ts")], { ...base, threads: [thread("far", "src/a.ts", 900)] });
    expect(rows.at(-2)).toMatchObject({ kind: "thread", placed: false });
  });

  it("isolates the target line so it can be scrolled to", () => {
    const rows = reviewRows([file(patch)], { ...base, target: { path: "src/a.ts", line: 6 } });
    expect(rows.find((row) => row.key === "target:src/a.ts")).toMatchObject({ rows: [{ right: 3 }], target: 6 });
    expect(shape(rows)).toEqual(["file", "hunk", "code 3", "code 1", "code 1", "hunk", "code 1", "end"]);
  });

  it("hides collapsed files and explains missing patches", () => {
    const rows = reviewRows([file(patch), file("", "logo.png")], { ...base, collapsed: new Set(["src/a.ts"]) });
    expect(shape(rows)).toEqual(["file", "end", "file", "notice", "end"]);
  });

  it("splits long files into small parts with unique keys", () => {
    const rows = reviewRows([file("@@ -0,0 +1,40 @@\n" + "+line\n".repeat(40))], base);
    expect(shape(rows)).toEqual(["file", "hunk", "code 16", "code 16", "code 8", "end"]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it("marks only the changed part of similar lines", () => {
    expect(changedRange("return rows.slice(0, 20)", "return rows.slice(0, 50)")).toEqual([[21, 22], [21, 22]]);
    expect(changedRange("alpha", "completely different")).toBeUndefined();
  });
});
