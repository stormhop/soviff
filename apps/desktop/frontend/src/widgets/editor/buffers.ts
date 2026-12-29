import { create } from "zustand";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import {
  isEditableFileDiffScope,
  parseFileDiffEntity,
} from "../diff/file-diff-entity";
export const bufferKey = (workspace: string, path: string) =>
  JSON.stringify([workspace, path]);
type DirtyState = {
  keys: Record<string, boolean>;
  sections: Record<string, string[]>;
};
export const useDirty = create<DirtyState>(() => ({
  keys: {},
  sections: {},
}));
export function writableTabFile(tab: Tab) {
  if (tab.contentType === "editor") return tab.entityId;
  if (tab.contentType !== "diff") return;
  const file = parseFileDiffEntity(tab.entityId);
  if (file && isEditableFileDiffScope(file.scope)) return file.path;
}

export function dirtyTabPaths(tab: Tab, state: DirtyState): string[] {
  const path = writableTabFile(tab);
  if (path && state.keys[bufferKey(tab.worktreeId, path)]) return [path];
  return state.sections[bufferKey(tab.worktreeId, tab.id)] ?? [];
}

export function setSectionDirty(
  ws: string,
  id: string,
  path: string,
  value: boolean,
) {
  const key = bufferKey(ws, id);
  const paths = useDirty.getState().sections[key] ?? [];
  if (paths.includes(path) === value) return;
  const next = value
    ? [...paths, path]
    : paths.filter((previous) => previous !== path);
  useDirty.setState((state) => {
    const sections = { ...state.sections };
    if (next.length) sections[key] = next;
    else delete sections[key];
    return { sections };
  });
}
export function setDirty(key: string, value: boolean) {
  if (!!useDirty.getState().keys[key] === value) return;
  useDirty.setState((s) => {
    const keys = { ...s.keys };
    if (value) keys[key] = true;
    else delete keys[key];
    return { keys };
  });
}

export function hasUnsavedPath(workspace: string, path: string) {
  return Object.keys(useDirty.getState().keys).some((key) => {
    const [ws, file] = JSON.parse(key);
    return ws === workspace && (file === path || file.startsWith(path + "/"));
  });
}

export function dirtyWorkspaceFiles(workspaceIds: ReadonlySet<string>) {
  const { keys, sections } = useDirty.getState();
  const files = new Map<string, string>();
  for (const key of Object.keys(keys)) {
    const [workspace, path] = JSON.parse(key) as [string, string];
    if (workspaceIds.has(workspace)) files.set(key, path);
  }
  for (const [key, paths] of Object.entries(sections)) {
    const [workspace] = JSON.parse(key) as [string, string];
    if (!workspaceIds.has(workspace)) continue;
    for (const path of paths) files.set(bufferKey(workspace, path), path);
  }
  return [...files.values()].sort();
}

export function parkWorkspaceEditors(workspaceId: string) {
  window.dispatchEvent(
    new CustomEvent("workspace-editors-inactive", { detail: workspaceId }),
  );
}
