import type { GitFile } from "../../shared/api/query-client";

const byName = new Intl.Collator(undefined, { numeric: true });

type Folder = {
  path: string;
  children: Map<string, Folder>;
  files: GitFile[];
  count: number;
  untracked: boolean;
  canDiscard: boolean;
};

export type GitRow = { path: string; depth: number } & (
  { file: GitFile } | { name: string; count: number; untracked: boolean; canDiscard: boolean }
);

function directory(path: string): Folder {
  return { path, children: new Map(), files: [], count: 0, untracked: true, canDiscard: false };
}

export function gitFileRows(files: GitFile[], tree: boolean): GitRow[] {
  const sorted = [...files].sort((a, b) => byName.compare(a.path, b.path));
  if (!tree) return sorted.map((file) => ({ file, path: file.path, depth: 0 }));
  const root = directory("");
  for (const file of sorted) {
    let dir = root;
    for (const name of file.path.split("/").slice(0, -1)) {
      let child = dir.children.get(name);
      if (!child) {
        child = directory(dir.path ? dir.path + "/" + name : name);
        dir.children.set(name, child);
      }
      child.count++;
      if (!file.submodule) child.canDiscard = true;
      if (file.status !== "?") child.untracked = false;
      dir = child;
    }
    dir.files.push(file);
  }
  const rows: GitRow[] = [];
  function visit(dir: Folder, depth: number) {
    for (let child of dir.children.values()) {
      while (!child.files.length && child.children.size === 1) child = child.children.values().next().value!;
      const { path, count, untracked, canDiscard } = child;
      rows.push({ path, name: path.slice(dir.path ? dir.path.length + 1 : 0), count, untracked, canDiscard, depth });
      visit(child, depth + 1);
    }
    for (const file of dir.files) rows.push({ file, path: file.path, depth });
  }
  visit(root, 0);
  return rows;
}

export function visibleGitRows(rows: GitRow[], collapsed: Set<string>) {
  if (!collapsed.size) return rows;
  let hiddenBelow = Infinity;
  return rows.filter((row) => {
    if (row.depth > hiddenBelow) return false;
    hiddenBelow = !("file" in row) && collapsed.has(row.path) ? row.depth : Infinity;
    return true;
  });
}
