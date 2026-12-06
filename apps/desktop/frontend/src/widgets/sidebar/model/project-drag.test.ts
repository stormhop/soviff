import { describe, expect, it } from "vitest";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import type { Row } from "./sidebar-rows";
import {
  collectProjectBlocks,
  computeProjectDragPreview,
  reorderProjectIds,
} from "./project-drag";

function makeProject(id: string): Project {
  return {
    id,
    name: id,
    displayName: id,
    path: `/tmp/${id}`,
    kind: "git",
    defaultBranch: "main",
    sortOrder: 0,
    addedAt: "2026-01-01T00:00:00Z",
    badgeColor: "",
    icon: "",
    iconImage: "",
    projectGroupId: "",
    projectGroupName: "",
    hiddenAt: "",
  } as unknown as Project;
}

function makeWorkspace(id: string, projectId: string): Workspace {
  return {
    id,
    projectId,
    displayName: id,
    path: `/tmp/${projectId}/${id}`,
    kind: "git",
    isMain: false,
    isArchived: false,
    isPinned: false,
    isSleeping: false,
    isUnread: false,
    manualOrder: 0,
    lastActivityAt: "2026-01-01T00:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
  } as Workspace;
}

describe("project-drag", () => {
  const rows: Row[] = [
    { type: "project", key: "p1", project: makeProject("p1"), count: 1 },
    { type: "workspace", key: "w1", workspace: makeWorkspace("w1", "p1"), depth: 0, childCount: 0, threads: [] },
    { type: "project", key: "p2", project: makeProject("p2"), count: 1 },
    { type: "workspace", key: "w2", workspace: makeWorkspace("w2", "p2"), depth: 0, childCount: 0, threads: [] },
    { type: "project", key: "p3", project: makeProject("p3"), count: 0 },
  ];

  it("collects contiguous project blocks with owned workspaces", () => {
    const blocks = collectProjectBlocks(rows);
    expect(blocks.map((b) => ({ id: b.projectId, keys: b.rowKeys }))).toEqual([
      { id: "p1", keys: ["p1", "w1"] },
      { id: "p2", keys: ["p2", "w2"] },
      { id: "p3", keys: ["p3"] },
    ]);
  });

  it("reorders project ids before and after targets", () => {
    expect(reorderProjectIds(["p1", "p2", "p3"], "p1", "p2", "after")).toEqual([
      "p2",
      "p1",
      "p3",
    ]);
    expect(reorderProjectIds(["p1", "p2", "p3"], "p3", "p1", "before")).toEqual([
      "p3",
      "p1",
      "p2",
    ]);
    expect(reorderProjectIds(["p1", "p2", "p3"], "p1", "p2", "before")).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
  });

  it("computes smooth downward and upward offsets and drop indicator", () => {
    const heights = new Map([
      ["p1", 72],
      ["p2", 80],
      ["p3", 36],
    ]);
    const preview = computeProjectDragPreview({
      rows,
      activeProjectId: "p1",
      targetProjectId: "p2",
      placement: "after",
      blockHeights: heights,
    });
    expect(preview.dimmedRowKeys.has("p1")).toBe(true);
    expect(preview.dimmedRowKeys.has("w1")).toBe(true);
    expect(preview.rowOffsets.get("p2")).toBe(-72);
    expect(preview.rowOffsets.get("w2")).toBe(-72);
    expect(preview.rowOffsets.has("p3")).toBe(false);
    expect(preview.indicator).toEqual({ rowKey: "w2", edge: "bottom" });
  });
});
