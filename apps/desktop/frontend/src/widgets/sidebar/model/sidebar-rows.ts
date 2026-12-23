import type { Space } from "../../../entities/session/model/generated";
import { projectSpaceId } from "../../../entities/space/model/spaces";
import { compareIds, compareNames } from "./text-order";
import type { FoundWorktree, Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import type { Thread } from "../../../entities/session/model/types";
import { splitWorkspaceName } from "../../../entities/workspace/model/workspace-name";
import { workspaceStatusDefinitions, workspaceStatusId, type WorkspaceBoardStatus } from "../../../entities/workspace/model/workspace-statuses";

export const visibilityOptions = {
  sleeping: "Sleeping",
  primary: "Default branch",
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
  view?: "sessions" | "workspaces";
  onlyOpen?: boolean;
  sort?: "manual" | "name" | "activity" | "agent";
  group?: keyof typeof groupingOptions;
  query: string;
  hiddenProjects: string[];
  hidden: (keyof typeof visibilityOptions)[];
};
export const defaultFilters: Filters = { query: "", hiddenProjects: [], hidden: [] };
export type Collapse = Record<string, boolean>;
export type Row = (
  | { type: "section-header"; name: string; count?: number; space?: Space; group?: { id: string; spaceId: string } }
  | {
      type: "project";
      project: Project;
      count: number;
      workspaces?: Workspace[];
    }
  | { type: "found-worktrees"; project: Project; worktrees: FoundWorktree[] }
  | { type: "project-agents"; project: Project; workspace: Workspace; threads: Thread[] }
  | { type: "session"; workspace: Workspace; thread: Thread; branch: string; emoji: string }
  | { type: "permissions"; workspace: Workspace }
  | { type: "workspace"; workspace: Workspace; depth: number; threads: Thread[]; childCount: number }
  | { type: "empty"; name: string }
) & { key: string; grouped?: boolean };
export const collapsedByDefault = (key: string) => key === "sleeping" || key.startsWith("found:");
export const spaceKey = (id: string) => "space:" + id;
export const projectGroupKey = (project: Project) =>
  "group:" + project.projectGroupId + (project.spaceId ? "@" + project.spaceId : "");
export const listedWithoutChats = (w: Workspace) => !w.isMain && w.creationSource !== "orchestration";
export const foundWorktreesKey = (projectId: string) => "found:" + projectId;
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
const defaultStatuses = workspaceStatusDefinitions({});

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
const activityRank: Record<string, number> = {
  needs: 0, blocked: 0, waiting_approval: 0, paused: 0,
  failed: 1, error: 1,
  working: 2, starting: 2, running: 2,
};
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
  sessions?: {
    pinned: ReadonlySet<string>;
    permissions: ReadonlyMap<string, unknown>;
    branches: boolean;
  },
  spaces: Space[] = [],
): Row[] {
  const rows: Row[] = [];
  const query = filters.query.trim().toLowerCase();
  const hidden = new Set(filters.hiddenProjects);
  const names = new Map(
    projects
      .filter((p) => !p.hiddenAt && !hidden.has(p.id))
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
  const pushFound = (project: Project) => {
    const worktrees = query ? [] : (project.foundWorktrees ?? []).filter((entry) => !entry.hidden);
    if (worktrees.length) rows.push({ type: "found-worktrees", key: foundWorktreesKey(project.id), project, worktrees });
  };
  const hideSleeping = filters.hidden.includes("sleeping");
  const inSleepingSection = (w: Workspace) => w.isSleeping && !hideSleeping;
  const matches = (w: Workspace) =>
    !query || [w.displayName, w.branch, names.get(w.projectId)].some((s) => s?.toLowerCase().includes(query));
  const visible = workspaces
    .filter(
      (w) =>
        names.has(w.projectId) &&
        !w.isArchived &&
        !(w.isSleeping && hideSleeping && !w.isMain) &&
        !(w.isMain && filters.hidden.includes("primary")) &&
        !(w.kind !== "folder" && !w.branch && filters.hidden.includes("detached")) &&
        !filters.hidden.some(
          (f) => f === "orchestration" && w.creationSource === f,
        ) &&
        (matches(w) || (sessions && chats.has(w.id))),
    )
    .sort(
      filters.sort === "name"
        ? (a, b) => compareNames(a.displayName || "", b.displayName || "") || compareIds(a.id, b.id)
        : filters.sort === "activity"
          ? recent
          : filters.sort === "agent"
            ? (a, b) => (activityRank[a.status] ?? 3) - (activityRank[b.status] ?? 3) || recent(a, b)
            : compareWorkspaces,
    );
  const byProject = new Map<string, Workspace[]>();
  const awakeChildren = new Map<string, Workspace[]>();
  for (const w of visible) {
    if (!matches(w)) {
      const results = chats.get(w.id)?.filter((t) =>
        [t.title, t.provider, t.model].some((s) => s?.toLowerCase().includes(query)));
      if (!results?.length) continue;
      chats.set(w.id, results);
    }
    if (!sessions && w.parentId && !inSleepingSection(w)) {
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
  const pending = sessions ? [] : visible.filter((w) => w.isPinned && !inSleepingSection(w));
  while (pending.length) {
    const parent = pending.pop()!;
    if (pinnedIds.has(parent.id)) continue;
    pinnedIds.add(parent.id);
    for (const child of awakeChildren.get(parent.id) ?? []) {
      if (child.projectId === parent.projectId) pending.push(child);
    }
  }
  const pinned = visible.filter((w) => pinnedIds.has(w.id));
  const sleeping = sessions ? [] : visible.filter(inSleepingSection);
  function section(key: string, name: string, count?: number) {
    rows.push({ type: "section-header", key, name, count });
  }
  if (pinned.length) {
    section("pinned", "Pinned");
    if (!collapse.pinned) tree(pinned);
  }
  if (!sessions) section("projects", "Projects");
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
        compareNames(first.label, second.label),
      );
      for (const [key, { label, members }] of sorted) {
        section(key, label, members.length);
        if (!collapse[key]) tree(members);
      }
    }
  } else if (!collapse.projects) {
    const sections = new Map<string, Map<string, Project[]>>();
    const sorted = [...projects].sort(
      (a, b) => Number(!!sessions?.pinned.has(b.id)) - Number(!!sessions?.pinned.has(a.id))
        || a.sortOrder - b.sortOrder || a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id),
    );
    for (const project of sorted) {
      const name = names.get(project.id);
      if (!name || (query && !byProject.has(project.id) && !name.toLowerCase().includes(query))) continue;
      if (sessions && filters.onlyOpen && !byProject.get(project.id)?.some(w => chats.has(w.id) || sessions.permissions.has(w.id))) continue;
      const key = project.projectGroupId && !sessions?.pinned.has(project.id) ? projectGroupKey(project) : project.id;
      const spaceId = projectSpaceId(project, spaces);
      const groups = sections.get(spaceId) ?? new Map<string, Project[]>();
      sections.set(spaceId, groups);
      const members = groups.get(key);
      if (members) members.push(project);
      else groups.set(key, [project]);
    }
    for (const space of [...spaces, undefined]) {
      const groups = sections.get(space?.id ?? "");
      if (!groups) continue;
      if (spaces.length) {
        const key = spaceKey(space?.id ?? "");
        const count = [...groups.values()].reduce((sum, members) => sum + members.length, 0);
        rows.push({ type: "section-header", key, name: space?.name ?? "No space", count, space });
        if (collapse[key]) continue;
      }
      for (const [key, members] of groups) {
        const grouped = !!members[0].projectGroupId && !sessions?.pinned.has(members[0].id);
        if (grouped) {
          rows.push({
            type: "section-header",
            key,
            name: members[0].projectGroupName || members[0].projectGroupId!,
            count: members.length,
            group: { id: members[0].projectGroupId!, spaceId: space?.id ?? "" },
          });
          if (collapse[key]) continue;
        }
        const start = rows.length;
        for (const project of members) {
          if (sessions) {
            const workspaces = (byProject.get(project.id) ?? []).sort(
              (a, b) => Number(!!b.isPinned) - Number(!!a.isPinned),
            );
            const count = workspaces.reduce((n, w) => n + (chats.get(w.id)?.length ?? 0), 0);
            rows.push({ type: "project", key: project.id, project, count, workspaces });
            if (collapse[project.id]) continue;
            pushFound(project);
            for (const workspace of workspaces) {
              const id = workspace.id;
              if (sessions.permissions.has(id)) rows.push({ type: "permissions", key: "permissions:" + id, workspace });
              const threads = chats.get(id) ?? [];
              if (!threads.length && (filters.onlyOpen || !listedWithoutChats(workspace))) continue;
              if (threads.length > 1 && openChats?.[id]) {
                const order = new Map(Array.from(openChats[id], (key, i) => [key, i]));
                threads.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
              }
              if (filters.sort && filters.sort !== "manual") {
                threads.sort((a, b) => {
                  if (filters.sort === "name") return compareNames(a.title, b.title);
                  if (filters.sort === "agent") {
                    const rank = (activityRank[a.status] ?? 3) - (activityRank[b.status] ?? 3);
                    if (rank) return rank;
                  }
                  return b.updatedAt.localeCompare(a.updatedAt);
                });
              }
              rows.push({ type: "project-agents", key: "agents:" + workspace.id, project, workspace, threads });
              if (threads.length > 1 && collapse["agents:" + workspace.id]) continue;
              const { name, emoji } = splitWorkspaceName(workspace.displayName);
              const branch = sessions.branches && !workspace.isMain ? workspace.branch || name : "";
              for (const thread of threads) {
                rows.push({ type: "session", key: "chat:" + thread.id, workspace, thread, branch, emoji });
              }
            }
            continue;
          }
          const group = (byProject.get(project.id) ?? []).filter(
            (w) => !pinnedIds.has(w.id) && !inSleepingSection(w),
          );
          rows.push({ type: "project", key: project.id, project, count: group.length });
          if (collapse[project.id]) continue;
          pushFound(project);
          tree(group);
        }
        if (grouped) for (const row of rows.slice(start)) row.grouped = true;
      }
    }
  }
  if (sleeping.length) {
    section("sleeping", "Sleeping", sleeping.length);
    if (collapse.sleeping === false) tree(sleeping);
  }
  if (sessions ? !rows.length : !visible.length)
    rows.push({
      type: "empty",
      key: "empty",
      name: workspaces.length ? "No matching workspaces" : "No workspaces",
    });
  return rows;
}
