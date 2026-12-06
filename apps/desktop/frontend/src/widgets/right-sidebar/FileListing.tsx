import { msg } from "../../shared/i18n/use-translate";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, Minus, Plus, Trash2, Undo2 } from "lucide-react";
import type { GitFile } from "../../shared/api/query-client";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { Hint } from "../../shared/ui/Hint";

type Directory = { path: string; folders: Map<string, Directory>; files: GitFile[] };
type Row = { path: string; name: string; depth: number; file?: GitFile };

function treeRows(files: GitFile[], collapsed: Set<string>) {
  const root: Directory = { path: "", folders: new Map(), files: [] };
  for (const file of files) {
    let dir = root;
    for (const name of file.path.split("/").slice(0, -1)) {
      let child = dir.folders.get(name);
      if (!child) {
        child = { path: dir.path ? dir.path + "/" + name : name, folders: new Map(), files: [] };
        dir.folders.set(name, child);
      }
      dir = child;
    }
    dir.files.push(file);
  }
  const rows: Row[] = [];
  function visit(dir: Directory, depth: number) {
    for (let child of dir.folders.values()) {
      while (!child.files.length && child.folders.size === 1) child = child.folders.values().next().value!;
      rows.push({ path: child.path, name: child.path.slice(dir.path ? dir.path.length + 1 : 0), depth });
      if (!collapsed.has(child.path)) visit(child, depth + 1);
    }
    for (const file of dir.files) rows.push({ path: file.path, name: file.path, depth, file });
  }
  visit(root, 0);
  return rows;
}

export function FileListing({
  files,
  tree,
  scrollElement,
  renderFile,
  folderAction,
  onDiscardFolder,
  busy,
}: {
  files: GitFile[];
  tree: boolean;
  scrollElement: HTMLDivElement | null;
  renderFile: (file: GitFile) => ReactNode;
  folderAction?: { staged: boolean; run: (files: GitFile[]) => void };
  onDiscardFolder?: (files: GitFile[]) => void;
  busy?: boolean;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const rows = useMemo(() => {
    const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    return tree
      ? treeRows(sorted, collapsed)
      : sorted.map((file) => ({ path: file.path, name: file.path, depth: 0, file }));
  }, [files, tree, collapsed]);
  const descendants = (path: string) => files.filter((f) => f.path.startsWith(path + "/"));
  return (
    <VirtualizedList<Row>
      rows={rows}
      scrollElement={scrollElement}
      getRowKey={(row) => row.path}
      renderRow={(row) =>
        row.file ? (
          <div key={row.path} style={{ paddingLeft: row.depth * 12 }}>
            {renderFile(row.file)}
          </div>
        ) : (
          <div key={row.path} className="rs-row scm-folder" style={{ paddingLeft: 8 + row.depth * 12 }}>
            <button
              className="scm-folder-toggle"
              aria-expanded={!collapsed.has(row.path)}
              onClick={() => {
                const next = new Set(collapsed);
                if (!next.delete(row.path)) next.add(row.path);
                setCollapsed(next);
              }}
            >
              {collapsed.has(row.path) ? (
                <Fragment>
                  <ChevronRight />
                  <Folder />
                </Fragment>
              ) : (
                <Fragment>
                  <ChevronDown />
                  <FolderOpen />
                </Fragment>
              )}
              <span>{row.name}</span>
            </button>
            {(folderAction || onDiscardFolder) && (
              <span className="rs-actions">
                {onDiscardFolder &&
                  (() => {
                    const folderFiles = descendants(row.path);
                    const allUntracked = folderFiles.length > 0 && folderFiles.every((f) => f.status === "?");
                    return (
                      <Hint label={allUntracked ? msg("Delete untracked in folder") : msg("Discard folder")}>
                        <button
                          disabled={busy}
                          aria-label={
                            (allUntracked ? msg("Delete untracked in folder ") : msg("Discard folder ")) + row.path
                          }
                          onClick={() => onDiscardFolder(folderFiles)}
                        >
                          {allUntracked ? <Trash2 /> : <Undo2 />}
                        </button>
                      </Hint>
                    );
                  })()}
                {folderAction && (
                  <Hint label={msg(folderAction.staged ? "Unstage folder" : "Stage folder")}>
                    <button
                      disabled={busy}
                      aria-label={msg(folderAction.staged ? "Unstage folder" : "Stage folder") + " " + row.path}
                      onClick={() => folderAction.run(descendants(row.path))}
                    >
                      {folderAction.staged ? <Minus /> : <Plus />}
                    </button>
                  </Hint>
                )}
              </span>
            )}
          </div>
        )
      }
    />
  );
}
