import { afterEach, expect, it } from "vitest";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import { fileDiffEntity } from "../diff/file-diff-entity";
import {
  bufferKey,
  dirtyTabPaths,
  hasUnsavedPath,
  setDirty,
  setSectionDirty,
  useDirty,
} from "./buffers";

function tab(
  id: string,
  entityId: string,
  contentType: Tab["contentType"] = "diff",
): Tab {
  return {
    id,
    entityId,
    contentType,
    worktreeId: "workspace",
    groupId: "main",
    label: id,
    customLabel: null,
    color: null,
    createdAt: 0,
    sortOrder: 0,
  };
}

afterEach(() => useDirty.setState({ keys: {}, sections: {} }));

it("shares unsaved changes between a file and its writable comparisons", () => {
  const path = "src/app.ts";
  setDirty(bufferKey("workspace", path), true);
  const state = useDirty.getState();
  expect(dirtyTabPaths(tab("editor", path, "editor"), state)).toEqual([path]);
  for (const scope of [
    "diff:working",
    "diff:unstaged",
    "diff:all:main",
    "diff:base:main",
  ]) {
    expect(
      dirtyTabPaths(tab(scope, fileDiffEntity(scope, path)), state),
    ).toEqual([path]);
  }
  for (const scope of ["diff:staged", "diff:commit:HEAD", "diff:branch:main"]) {
    expect(
      dirtyTabPaths(tab(scope, fileDiffEntity(scope, path)), state),
    ).toEqual([]);
  }
});

it("tracks multiple edited sections independently in each open comparison", () => {
  const first = tab("first", "diff:working");
  const second = tab("second", "diff:all:main");
  setSectionDirty("workspace", first.id, "a.ts", true);
  setSectionDirty("workspace", first.id, "b.ts", true);
  setSectionDirty("workspace", second.id, "a.ts", true);
  setSectionDirty("workspace", first.id, "a.ts", false);
  expect(dirtyTabPaths(first, useDirty.getState())).toEqual(["b.ts"]);
  expect(dirtyTabPaths(second, useDirty.getState())).toEqual(["a.ts"]);
  setSectionDirty("workspace", first.id, "b.ts", false);
  expect(useDirty.getState().sections).toEqual({
    [bufferKey("workspace", second.id)]: ["a.ts"],
  });
});

it("guards dirty files and their ancestors only in the same workspace", () => {
  setDirty(bufferKey("workspace", "src/lib/a.ts"), true);
  expect(hasUnsavedPath("workspace", "src/lib/a.ts")).toBe(true);
  expect(hasUnsavedPath("workspace", "src")).toBe(true);
  expect(hasUnsavedPath("workspace", "src/l")).toBe(false);
  expect(hasUnsavedPath("other", "src")).toBe(false);
});
