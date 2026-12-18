import { describe, expect, it } from "vitest";
import { gitFileRows, visibleGitRows } from "./git-file-tree";

const files = [
  { path: "README.md", status: "M" },
  { path: "apps/desktop/src/a10.ts", status: "?" },
  { path: "apps/desktop/cmd/fakeagent/main.go", status: "M" },
  { path: "apps/desktop/src/a2.ts", status: "?" },
  { path: "apps/desktop/src/i18n/ru.json", status: "?" },
  { path: "apps/desktop/app.go", status: "A" },
];

describe("Git file tree", () => {
  it("counts descendant files and compresses only single-child directories without files", () => {
    const rows = gitFileRows(files, true);
    expect(
      rows.map((row) => ("file" in row ? [row.file.path, row.depth] : [row.name, row.count, row.depth])),
    ).toEqual([
      ["apps/desktop", 5, 0],
      ["cmd/fakeagent", 1, 1],
      ["apps/desktop/cmd/fakeagent/main.go", 2],
      ["src", 3, 1],
      ["i18n", 1, 2],
      ["apps/desktop/src/i18n/ru.json", 3],
      ["apps/desktop/src/a2.ts", 2],
      ["apps/desktop/src/a10.ts", 2],
      ["apps/desktop/app.go", 1],
      ["README.md", 0],
    ]);
    expect(rows[0]).toMatchObject({ untracked: false });
    expect(rows[3]).toMatchObject({ untracked: true });
    expect(rows[1].path).toBe("apps/desktop/cmd/fakeagent");
  });

  it("offers discard only for directories containing a file outside submodules", () => {
    const rows = gitFileRows([
      { path: "root/a/dependency", status: "M", submodule: true },
      { path: "root/b/src/readme", status: "?" },
    ], true);
    expect(rows.filter(row => !("file" in row))).toMatchObject([
      { path: "root", canDiscard: true },
      { path: "root/a", canDiscard: false },
      { path: "root/b/src", canDiscard: true },
    ]);
  });

  it("keeps a nested collapse when its parent is reopened", () => {
    const rows = gitFileRows(files, true);
    const collapsed = new Set(["apps/desktop", "apps/desktop/src"]);
    expect(visibleGitRows(rows, collapsed).map((row) => row.path)).toEqual(["apps/desktop", "README.md"]);
    collapsed.delete("apps/desktop");
    expect(visibleGitRows(rows, collapsed).map((row) => row.path)).toEqual([
      "apps/desktop",
      "apps/desktop/cmd/fakeagent",
      "apps/desktop/cmd/fakeagent/main.go",
      "apps/desktop/src",
      "apps/desktop/app.go",
      "README.md",
    ]);
  });

  it("keeps the input intact and shows all names with no folder rows in list mode", () => {
    const rows = gitFileRows(files, false);
    expect(rows).toHaveLength(files.length);
    expect(rows.every((row) => "file" in row && row.depth === 0)).toBe(true);
    expect(files[0].path).toBe("README.md");
  });
});
