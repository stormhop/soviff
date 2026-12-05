import { compareCodePoints, createSidebarTextComparator } from "./text-order";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import type { Thread } from "../../../entities/session/model/types";
import { workspaceStatusDefinitions, workspaceStatusId, type WorkspaceBoardStatus } from "../../../entities/workspace/model/workspace-statuses";

export const visibilityOptions = {
  sleeping: "Sleeping",
  primary: "Default branch",
  automation: "Automation-created",
  orchestration: "Orchestration-created",
  detached: "Detached HEAD",
};
export const groupingOptions = {
  project: "Project",
  status: "Status",
  review: "PR / MR",
  none: "None",
};
export type Filters = {
  sort?: "manual" | "name" | "activity" | "agent";
  group?: keyof typeof groupingOptions;
  query: string;
  hiddenProjects: string[];
  hidden: (keyof typeof visibilityOptions)[];
};
export const defaultFilters: Filters = { query: "", hiddenProjects: [], hidden: [] };
export type Collapse = Record<string, boolean>;
export type Row = (
  | { type: "section-header"; name: string; count?: number }
  | { type: "project"; project: Project; count: number }
  | { type: "workspace"; workspace: Workspace; depth: number; threads: Thread[]; childCount: number }
  | { type: "empty"; name: string }
) & { key: string };
export function compareWorkspaces(a: Workspace, b: Workspace) {
  return (
    Number(Boolean(b.isMain)) - Number(Boolean(a.isMain)) ||
    (a.manualOrder ?? Infinity) - (b.manualOrder ?? Infinity) ||
    b.lastActivityAt.localeCompare(a.lastActivityAt) ||
    a.id.localeCompare(b.id)
  );
}
export function selectRange(order: string[], anchor: string, target: string) {
  const a = order.indexOf(anchor),
    b = order.indexOf(target);
  return a < 0 || b < 0 ? [target] : order.slice(Math.min(a, b), Math.max(a, b) + 1);
}
const defaultStatuses = workspaceStatusDefinitions({ workspaceStatuses: "" });

export function workspaceGroup(w: Workspace, mode: Filters["group"], statuses = defaultStatuses) {
  if (mode === "status") {
    const status = workspaceStatusId(w.workspaceStatus, statuses);
    return { key: "status:" + status, label: statuses.find((entry) => entry.id === status)?.label ?? status };
  }
  if (mode === "review") {
    const status = w.review?.isDraft ? "Draft" : w.review?.state || "No review";
    return { key: "review:" + status, label: status };
  }
  return { key: "", label: "" };
}
const activityRank: Record<string, number> = { needs: 0, failed: 1, working: 2 };
const recent = (a: Workspace, b: Workspace) => b.lastActivityAt.localeCompare(a.lastActivityAt) || a.id.localeCompare(b.id);
const workspaceGroupOrder = new Map([
  "review:Open", "review:Draft", "review:Merged", "review:Closed", "review:No review",
].map((key, index) => [key, index]));
export function buildSidebarRows(
  projects: Project[],
  workspaces: Workspace[],
  threads: Thread[],
  filters: Filters,
  collapse: Collapse,
  openChats?: Record<string, ReadonlySet<string>>,
  statuses: WorkspaceBoardStatus[] = defaultStatuses,
): Row[] {
  const rows: Row[] = [];
  const query = filters.query.trim().toLowerCase();
  const names = new Map(
    projects
      .filter((p) => !p.hiddenAt && !filters.hiddenProjects.includes(p.id))
      .map((p) => [p.id, [p.displayName, p.projectGroupName].filter(Boolean).join(" ")]),
  );
  const chats = new Map<string, Thread[]>();
  for (const t of threads) {
    if (!t.workspaceId || t.archived) continue;
    if (openChats && !openChats[t.workspaceId]?.has(t.id)) continue;
    const group = chats.get(t.workspaceId) ?? [];
    group.push(t);
    chats.set(t.workspaceId, group);
  }
  const hideSleeping = filters.hidden.includes("sleeping");
  const inSleepingSection = (w: Workspace) => w.isSleeping && !hideSleeping;
  const compareText = createSidebarTextComparator();
  const visible = workspaces
    .filter(
      (w) =>
        names.has(w.projectId) &&
        !w.isArchived &&
        !(w.isSleeping && hideSleeping && !w.isMain) &&
        !(w.isMain && filters.hidden.includes("primary")) &&
        !(w.kind !== "folder" && !w.branch && filters.hidden.includes("detached")) &&
        !filters.hidden.some(
          (f) => (f === "automation" || f === "orchestration") && w.creationSource === f,
        ) &&
        [w.displayName, w.branch, names.get(w.projectId)].some((s) => s?.toLowerCase().includes(query)),
    )
    .sort(
      filters.sort === "name"
        ? (a, b) => compareText(a.displayName || "", b.displayName || "") || compareCodePoints(a.id, b.id)
        : filters.sort === "activity"
          ? recent
          : filters.sort === "agent"
            ? (a, b) => (activityRank[a.status] ?? 3) - (activityRank[b.status] ?? 3) || recent(a, b)
            : compareWorkspaces,
    );
  const byProject = new Map<string, Workspace[]>();
  const awakeChildren = new Map<string, Workspace[]>();
  for (const w of visible) {
    if (w.parentId && !inSleepingSection(w)) {
      const siblings = awakeChildren.get(w.parentId) ?? [];
      siblings.push(w);
      awakeChildren.set(w.parentId, siblings);
    }
    const group = byProject.get(w.projectId) ?? [];
    group.push(w);
    byProject.set(w.projectId, group);
  }
  function tree(list: Workspace[]) {
    const members = new Map(list.map((w) => [w.id, w.projectId]));
    const parents = new Map<string, string>();
    const children = new Map<string, Workspace[]>();
    for (const w of list) {
      if (!w.parentId || members.get(w.parentId) !== w.projectId) continue;
      let ancestor: string | undefined = w.parentId;
      while (ancestor && ancestor !== w.id) ancestor = parents.get(ancestor);
      if (ancestor === w.id) continue;
      parents.set(w.id, w.parentId);
      const group = children.get(w.parentId) ?? [];
      group.push(w);
      children.set(w.parentId, group);
    }
    const seen = new Set<string>();
    function visit(w: Workspace, depth: number) {
      if (seen.has(w.id)) return;
      seen.add(w.id);
      const group = chats.get(w.id) ?? [];
      rows.push({
        type: "workspace",
        key: w.id,
        workspace: w,
        depth,
        childCount: children.get(w.id)?.length ?? 0,
        threads: group.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      });
      if (!collapse["children:" + w.id]) {
        children.get(w.id)?.forEach((child) => visit(child, depth + 1));
      }
    }
    for (const w of list) if (!parents.has(w.id)) visit(w, 0);
  }
  const pinnedIds = new Set<string>();
  const pending = visible.filter((w) => w.isPinned && !inSleepingSection(w));
  while (pending.length) {
    const parent = pending.pop()!;
    if (pinnedIds.has(parent.id)) continue;
    pinnedIds.add(parent.id);
    for (const child of awakeChildren.get(parent.id) ?? []) {
      if (child.projectId === parent.projectId) pending.push(child);
    }
  }
  const pinned = visible.filter((w) => pinnedIds.has(w.id));
  const sleeping = visible.filter(inSleepingSection);
  function section(key: string, name: string, count?: number) {
    rows.push({ type: "section-header", key, name, count });
  }
  if (pinned.length) {
    section("pinned", "Pinned");
    if (!collapse.pinned) tree(pinned);
  }
  section("projects", "Projects");
  if (!collapse.projects && filters.group && filters.group !== "project") {
    const awake = visible.filter((w) => !pinnedIds.has(w.id) && !inSleepingSection(w));
    if (filters.group === "none") {
      tree(awake);
    } else {
      const groups = new Map<string, { label: string; members: Workspace[] }>();
      for (const w of awake) {
        const { key, label } = workspaceGroup(w, filters.group, statuses);
        const group = groups.get(key) ?? { label, members: [] };
        group.members.push(w);
        groups.set(key, group);
      }
      const order = filters.group === "status"
        ? new Map(statuses.map((status, index) => ["status:" + status.id, index]))
        : workspaceGroupOrder;
      const sorted = [...groups].sort(([a, first], [b, second]) =>
        (order.get(a) ?? order.size) -
        (order.get(b) ?? order.size) ||
        compareText(first.label, second.label),
      );
      for (const [key, { label, members }] of sorted) {
        section(key, label, members.length);
        if (!collapse[key]) tree(members);
      }
    }
  } else if (!collapse.projects) {
    const groups = new Map<string, Project[]>();
    const sorted = [...projects].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.addedAt.localeCompare(b.addedAt),
    );
    for (const project of sorted) {
      const name = names.get(project.id);
      if (!name || (query && !byProject.has(project.id) && !name.toLowerCase().includes(query))) continue;
      const key = project.projectGroupId ? "group:" + project.projectGroupId : project.id;
      const members = groups.get(key);
      if (members) members.push(project);
      else groups.set(key, [project]);
    }
    for (const [key, members] of groups) {
      if (members[0].projectGroupId) {
        section(key, members[0].projectGroupName || members[0].projectGroupId, members.length);
        if (collapse[key]) continue;
      }
      for (const project of members) {
        const group = (byProject.get(project.id) ?? []).filter(
          (w) => !pinnedIds.has(w.id) && !inSleepingSection(w),
        );
        rows.push({ type: "project", key: project.id, project, count: group.length });
        if (!collapse[project.id]) tree(group);
      }
    }
  }
  if (sleeping.length) {
    section("sleeping", "Sleeping", sleeping.length);
    if (collapse.sleeping === false) tree(sleeping);
  }
  if (!visible.length)
    rows.push({
      type: "empty",
      key: "empty",
      name: workspaces.length ? "No matching workspaces" : "No workspaces",
    });
  return rows;
}
