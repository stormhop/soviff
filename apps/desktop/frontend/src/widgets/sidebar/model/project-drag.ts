import type { Project } from "../../../entities/workspace/model/generated-workspace";
import type { Row } from "./sidebar-rows";

export type ProjectDragPlacement = "before" | "after";

export type ProjectBlock = {
  projectId: string;
  startIndex: number;
  endIndex: number;
  rowKeys: string[];
};

export function collectProjectBlocks(rows: readonly Row[]): ProjectBlock[] {
  const blocks: ProjectBlock[] = [];
  let current: ProjectBlock | null = null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.type === "project") {
      current = {
        projectId: row.key,
        startIndex: i,
        endIndex: i,
        rowKeys: [row.key],
      };
      blocks.push(current);
      continue;
    }
    if (row.type === "section-header") {
      current = null;
      continue;
    }
    if (current) {
      if (
        (row.type === "project-agents" && row.project.id === current.projectId) ||
        ("workspace" in row && row.workspace.projectId === current.projectId) ||
        row.type === "empty"
      ) {
        current.endIndex = i;
        current.rowKeys.push(row.key);
      } else {
        current = null;
      }
    }
  }
  return blocks;
}

export function reorderProjectIds(
  projectIds: readonly string[],
  activeId: string,
  targetId: string,
  placement: ProjectDragPlacement,
  pinned?: ReadonlySet<string>,
): string[] {
  if (pinned?.size) {
    const sameSection = (id: string) => pinned.has(id) === pinned.has(activeId);
    const group = reorderProjectIds(projectIds.filter(sameSection), activeId, targetId, placement);
    let index = 0;
    return projectIds.map((id) => sameSection(id) ? group[index++] : id);
  }
  const from = projectIds.indexOf(activeId);
  const target = projectIds.indexOf(targetId);
  if (from < 0 || target < 0 || activeId === targetId) {
    return [...projectIds];
  }
  const without = projectIds.filter((id) => id !== activeId);
  const targetIndex = without.indexOf(targetId);
  const insertAt = placement === "after" ? targetIndex + 1 : targetIndex;
  const next = [...without];
  next.splice(insertAt, 0, activeId);
  return next;
}

export type ProjectDrop = {
  targetProjectId: string;
  placement: ProjectDragPlacement;
  group?: { id: string; name: string };
  headerKey?: string;
};

const ungrouped = { id: "", name: "" };

export function projectGroupDrop({ activeId, target, placement, below, lastInGroup, pinned }: {
  activeId: string;
  target: Project;
  placement: ProjectDragPlacement;
  below: boolean;
  lastInGroup: boolean;
  pinned: ReadonlySet<string>;
}): ProjectDrop | null {
  const leaves = below && lastInGroup && !!target.projectGroupId;
  if (target.id === activeId)
    return leaves && !pinned.has(activeId) ? { targetProjectId: activeId, placement: "after", group: ungrouped } : null;
  if (pinned.has(activeId)) return { targetProjectId: target.id, placement };
  return {
    targetProjectId: target.id,
    placement,
    group: target.projectGroupId && !leaves
      ? { id: target.projectGroupId, name: target.projectGroupName ?? "" }
      : ungrouped,
  };
}

export function groupHeaderDrop({ activeId, headerKey, members, above, pinned }: {
  activeId: string;
  headerKey: string;
  members: readonly Project[];
  above: boolean;
  pinned: ReadonlySet<string>;
}): ProjectDrop | null {
  if (!members.length || pinned.has(activeId)) return null;
  const others = members.filter((project) => project.id !== activeId);
  if (above) return { targetProjectId: (others[0] ?? members[0]).id, placement: "before", group: ungrouped, headerKey };
  if (others.length < members.length) return null;
  const last = others[others.length - 1];
  return {
    targetProjectId: last.id,
    placement: "after",
    group: { id: last.projectGroupId ?? "", name: last.projectGroupName ?? "" },
    headerKey,
  };
}

export function gatherGroups(projectIds: readonly string[], groupOf: (id: string) => string): string[] {
  const members = new Map<string, string[]>();
  for (const id of projectIds) {
    const key = groupOf(id) || id;
    const ids = members.get(key);
    if (ids) ids.push(id);
    else members.set(key, [id]);
  }
  return [...members.values()].flat();
}

export function projectDropBoundary(
  blocks: readonly ProjectBlock[],
  activeId: string,
  targetId: string,
  pinned: ReadonlySet<string>,
) {
  const isPinned = pinned.has(activeId);
  if (isPinned === pinned.has(targetId)) return null;
  const index = blocks.findIndex((block) => !pinned.has(block.projectId));
  const boundary = blocks[isPinned ? index - 1 : index];
  if (!boundary) return null;
  return {
    targetProjectId: boundary.projectId,
    placement: isPinned ? "after" as const : "before" as const,
  };
}

export type ProjectDragPreview = {
  rowOffsets: Map<string, number>;
  dimmedRowKeys: Set<string>;
  indicator: { rowKey: string; edge: "top" | "bottom"; outside?: boolean } | null;
  intoGroup?: string;
};

export function computeProjectDragPreview(args: {
  rows: readonly Row[];
  activeProjectId: string | null;
  targetProjectId: string | null;
  placement: ProjectDragPlacement | null;
  blockHeights?: ReadonlyMap<string, number>;
  headerKey?: string;
  group?: ProjectDrop["group"];
}): ProjectDragPreview {
  const rowOffsets = new Map<string, number>();
  const dimmedRowKeys = new Set<string>();
  if (!args.activeProjectId) {
    return { rowOffsets, dimmedRowKeys, indicator: null };
  }
  const blocks = collectProjectBlocks(args.rows);
  const activeBlock = blocks.find((b) => b.projectId === args.activeProjectId);
  if (!activeBlock) {
    return { rowOffsets, dimmedRowKeys, indicator: null };
  }
  for (const key of activeBlock.rowKeys) {
    dimmedRowKeys.add(key);
  }
  if (!args.targetProjectId || !args.placement) {
    return { rowOffsets, dimmedRowKeys, indicator: null };
  }
  if (args.headerKey) {
    return args.group?.id
      ? { rowOffsets, dimmedRowKeys, indicator: null, intoGroup: args.headerKey }
      : { rowOffsets, dimmedRowKeys, indicator: { rowKey: args.headerKey, edge: "top" } };
  }
  const activeRow = args.rows[activeBlock.startIndex];
  const regroups = !!args.group && activeRow.type === "project" && args.group.id !== (activeRow.project.projectGroupId ?? "");
  const ids = blocks.map((b) => b.projectId);
  const nextIds = reorderProjectIds(
    ids,
    args.activeProjectId,
    args.targetProjectId,
    args.placement,
  );
  const unchanged =
    nextIds.length === ids.length && nextIds.every((id, i) => id === ids[i]);
  if (unchanged && !regroups) {
    return { rowOffsets, dimmedRowKeys, indicator: null };
  }

  const heightOf = (block: ProjectBlock) => {
    const measured = args.blockHeights?.get(block.projectId);
    if (typeof measured === "number" && measured > 0) return measured;
    return block.rowKeys.reduce((sum, key, index) => {
      if (index === 0) return sum + 36;
      const row = args.rows[block.startIndex + index];
      return sum + (row?.type === "empty" ? 24 : 35);
    }, 0);
  };

  const blockById = new Map(blocks.map((b) => [b.projectId, b]));
  const currentTop = new Map<string, number>();
  let y = 0;
  for (const block of blocks) {
    currentTop.set(block.projectId, y);
    y += heightOf(block);
  }

  const nextTop = new Map<string, number>();
  y = 0;
  for (const id of nextIds) {
    const block = blockById.get(id);
    if (!block) continue;
    nextTop.set(id, y);
    y += heightOf(block);
  }

  for (const block of blocks) {
    if (block.projectId === args.activeProjectId) continue;
    const fromY = currentTop.get(block.projectId) ?? 0;
    const toY = nextTop.get(block.projectId) ?? fromY;
    const delta = toY - fromY;
    if (Math.abs(delta) >= 0.5) {
      for (const key of block.rowKeys) {
        rowOffsets.set(key, delta);
      }
    }
  }

  const targetBlock = blockById.get(args.targetProjectId);
  const indicator = targetBlock
    ? args.placement === "before"
      ? { rowKey: targetBlock.rowKeys[0], edge: "top" as const }
      : {
          rowKey: targetBlock.rowKeys[targetBlock.rowKeys.length - 1],
          edge: "bottom" as const,
          ...(args.group && !args.group.id && { outside: true }),
        }
    : null;

  return { rowOffsets, dimmedRowKeys, indicator };
}

export function moveProjectGroup(
  projectIds: readonly string[],
  members: ReadonlySet<string>,
  targets: readonly string[],
  placement: ProjectDragPlacement,
): string[] {
  const moved = projectIds.filter((id) => members.has(id));
  const rest = projectIds.filter((id) => !members.has(id));
  const positions = targets.map((id) => rest.indexOf(id)).filter((index) => index >= 0);
  if (!moved.length || !positions.length) return [...projectIds];
  rest.splice(placement === "before" ? Math.min(...positions) : Math.max(...positions) + 1, 0, ...moved);
  return rest;
}

export function groupRowKeys(rows: readonly Row[], headerKey: string): string[] {
  const start = rows.findIndex((row) => row.key === headerKey);
  if (start < 0) return [];
  let end = start + 1;
  while (end < rows.length && rows[end].grouped) end++;
  return rows.slice(start, end).map((row) => row.key);
}
