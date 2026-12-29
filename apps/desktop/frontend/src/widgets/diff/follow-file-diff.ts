import type { Tab } from "../../entities/workspace-layout/model/layout";
import { apply, currentLayout } from "../../entities/workspace-layout/model/tabs-store";
import { api } from "../../shared/api/client";
import type { GitState } from "../../shared/api/query-client";
import { dirtyTabPaths, useDirty } from "../editor/buffers";
import { fileDiffEntity, parseFileDiffEntity } from "./file-diff-entity";

type FileSections = Pick<GitState, "staged" | "unstaged">;

function moveTab(tab: Tab, scope: string, path: string) {
  if (dirtyTabPaths(tab, useDirty.getState()).length) return;
  apply(tab.worktreeId, { type: "patch", id: tab.id, patch: { entityId: fileDiffEntity(scope, path) } });
}

type GitSnapshot = Pick<GitState, "branch" | "head" | "conflictFiles"> & FileSections;
const lastSeen = new Map<string, { path: string; branch: string; head: string }>();

export async function followFile(tab: Tab, repo: string, git: GitSnapshot, missing: boolean, cancelled: () => boolean) {
  const file = parseFileDiffEntity(tab.entityId);
  if (!file || !["diff:staged", "diff:unstaged", "diff:working"].includes(file.scope)) return;
  const { path, scope } = file;
  if (Object.hasOwn(git.conflictFiles ?? {}, path)) {
    if (scope === "diff:staged" || (scope === "diff:working" && missing)) moveTab(tab, "diff:unstaged", path);
    return;
  }
  const contains = (files: { path: string }[]) => files.some((item) => item.path === path);
  const staged = contains(git.staged);
  const unstaged = contains(git.unstaged);
  if (missing && staged && unstaged && scope === "diff:working") return moveTab(tab, "diff:staged", path);
  if ((staged && scope !== "diff:unstaged") || (unstaged && scope !== "diff:staged")) {
    lastSeen.set(tab.id, { path, branch: git.branch, head: git.head });
    return;
  }
  if (!missing) return;
  if (staged) return moveTab(tab, "diff:staged", path);
  const seen = lastSeen.get(tab.id);
  if (seen?.path === path && seen.branch === git.branch && seen.head !== git.head && git.head) {
    const commit = await api<string>("git/path-commit", { repo, workspaceId: tab.worktreeId, base: seen.head, head: git.head, path })
      .catch(() => "");
    if (cancelled()) return;
    if (commit) return moveTab(tab, "diff:commit:" + commit, path);
  }
  if (unstaged) moveTab(tab, "diff:unstaged", path);
}

export function followCommittedFiles(ws: string, before: FileSections, head: string) {
  const committed = new Set(before.staged.map((file) => file.path));
  const remaining = new Set(before.unstaged.map((file) => file.path));
  for (const tab of currentLayout(ws)?.tabs ?? []) {
    const file = tab.contentType === "diff" && parseFileDiffEntity(tab.entityId);
    if (!file || !committed.has(file.path)) continue;
    const leaves = file.scope === "diff:staged" ||
      ((file.scope === "diff:unstaged" || file.scope === "diff:working") && !remaining.has(file.path));
    if (leaves) moveTab(tab, "diff:commit:" + head, file.path);
  }
}
