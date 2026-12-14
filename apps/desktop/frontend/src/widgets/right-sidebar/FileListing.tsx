import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, Minus, Plus, Trash2, Undo2 } from "lucide-react";
import type { GitFile } from "../../shared/api/query-client";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { Hint } from "../../shared/ui/Hint";
import { fileCount } from "./ChangeScope";
import { usePanelMemory } from "./usePanelMemory";
import { gitFileRows, visibleGitRows, type GitRow } from "./git-file-tree";

const rowKey = (row: GitRow) => ("file" in row ? "file:" : "dir:") + row.path;
const indent = (depth: number) => ({ "--scm-depth": depth }) as CSSProperties;
const expanded = new Set<string>();

export function FileListing({
  files,
  tree,
  scope,
  filter,
  scrollElement,
  renderFile,
  folderAction,
  onDiscardFolder,
  busy,
}: {
  files: GitFile[];
  tree: boolean;
  scope: string;
  filter: string;
  scrollElement: HTMLDivElement | null;
  renderFile: (file: GitFile) => ReactNode;
  folderAction?: { staged: boolean; run: (files: GitFile[]) => void };
  onDiscardFolder?: (files: GitFile[]) => void;
  busy?: boolean;
}) {
  const [folders, setFolders] = usePanelMemory<string[]>("folders", scope, []);
  const [search, setSearch] = useState<{ query: string; folders: Set<string> }>();
  useEffect(() => {
    if (!filter) setSearch(undefined);
  }, [filter]);
  const saved = useMemo(() => new Set(folders), [folders]);
  const collapsed = !filter ? saved : search?.query === filter ? search.folders : expanded;
  const entries = useMemo(() => gitFileRows(files, tree), [files, tree]);
  const rows = useMemo(() => (tree ? visibleGitRows(entries, collapsed) : entries), [entries, tree, collapsed]);
  const toggle = (path: string) => {
    const next = new Set(collapsed);
    if (!next.delete(path)) next.add(path);
    if (filter) setSearch({ query: filter, folders: next });
    else setFolders([...next]);
  };
  const descendants = (path: string) => files.filter((f) => f.path.startsWith(path + "/"));
  return (
    <VirtualizedList<GitRow>
      rows={rows}
      scrollElement={scrollElement}
      getRowKey={rowKey}
      renderRow={(row) =>
        "file" in row ? (
          tree ? (
            <div style={indent(row.depth)}>{renderFile(row.file)}</div>
          ) : (
            renderFile(row.file)
          )
        ) : (
          <div className="rs-row scm-folder" data-folder={row.path} style={indent(row.depth)}>
            <button
              type="button"
              className="scm-folder-toggle"
              aria-expanded={!collapsed.has(row.path)}
              aria-label={row.name}
              aria-description={fileCount(row.count)}
              onClick={() => toggle(row.path)}
              onKeyDown={(event) => {
                if (
                  (event.key === "ArrowRight" && collapsed.has(row.path)) ||
                  (event.key === "ArrowLeft" && !collapsed.has(row.path))
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  toggle(row.path);
                }
              }}
            >
              {collapsed.has(row.path) ? <ChevronRight /> : <ChevronDown />}
              {collapsed.has(row.path) ? <Folder /> : <FolderOpen />}
              <span>{row.name}</span>
              <span className="scm-folder-count" aria-hidden>
                {row.count}
              </span>
            </button>
            {(folderAction || onDiscardFolder) && (
              <span className="rs-actions">
                {onDiscardFolder && descendants(row.path).some((file) => !file.submodule) && (
                  <Hint label={row.untracked ? msg("Delete untracked in folder") : msg("Discard folder")}>
                    <button
                      disabled={busy}
                      aria-label={
                        (row.untracked ? msg("Delete untracked in folder ") : msg("Discard folder ")) + row.path
                      }
                      onClick={() => onDiscardFolder(descendants(row.path))}
                    >
                      {row.untracked ? <Trash2 /> : <Undo2 />}
                    </button>
                  </Hint>
                )}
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
