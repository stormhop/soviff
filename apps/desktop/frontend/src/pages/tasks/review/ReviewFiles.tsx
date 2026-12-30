import { memo, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, MessageSquare } from "lucide-react";
import { msg as en } from "../../../shared/i18n/english";
import { plainText } from "../../../shared/lib/markdown-text";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { Input } from "../../../shared/ui/input";
import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import { ChangeFileIcon } from "../../../widgets/right-sidebar/ChangeFileIcon";
import { visibleGitRows, type GitRow } from "../../../widgets/right-sidebar/git-file-tree";
import { RailPageViews } from "../../rail-page/RailPage";
import type { Thread } from "../ReviewDiscussion";
import { threadLocation } from "../thread-location";
import { readPatch, type FilePatch } from "./diff-rows";

const letters: Record<string, string> = { added: "A", new: "A", removed: "D", deleted: "D", renamed: "R", copied: "C" };
export const statusLetter = (status?: string) => letters[status ?? ""] ?? "M";
const rowKey = (row: GitRow) => ("file" in row ? "file:" : "folder:") + row.path;

export const ReviewFiles = memo(function ReviewFiles({ rows, files, current, filter, onFilter, threads, onFile, onThread }: {
  rows: GitRow[];
  files: ReadonlyMap<string, FilePatch>;
  current?: string;
  filter: string;
  onFilter: (value: string) => void;
  threads: Thread[];
  onFile: (path: string) => void;
  onThread: (thread: Thread) => void;
}) {
  const [view, show] = useState<"files" | "threads">("files");
  const [closed, close] = useState<Set<string>>(new Set());
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const visible = useMemo(() => visibleGitRows(rows, filter.trim() ? new Set() : closed), [rows, closed, filter]);
  const discussed = useMemo(() => new Set(threads.map((thread) => thread.path)), [threads]);
  return (
    <aside className="review-files" aria-label={en("Changed files")}>
      <div className="review-files-tabs">
        <RailPageViews<"files" | "threads">
          label={en("Changes navigation")}
          value={view}
          onValueChange={show}
          items={[
            { value: "files", label: en("Files"), count: files.size },
            { value: "threads", label: en("Threads"), count: threads.length },
          ]}
        />
      </div>
      {view === "files" && (
        <div className="review-files-filter">
          <Input
            density="compact"
            aria-label={en("Filter files")}
            placeholder={en("Filter files")}
            value={filter}
            onChange={(event) => onFilter(event.target.value)}
          />
        </div>
      )}
      {view === "files" && files.values().next().value?.limited && (
        <p role="status" className="px-3 pb-2 text-muted-foreground">{en("Showing the first 3,000 files.")}</p>
      )}
      <div className="scrollbar-sleek" ref={setViewport}>
        {view === "threads" ? (
          threads.length ? threads.map((thread) => {
            const { line } = threadLocation(thread);
            const first = thread.messages?.[0];
            return (
              <button type="button" key={thread.id} className="review-files-thread" onClick={() => onThread(thread)}>
                <span>
                  <MessageSquare />
                  <span className="truncate font-mono">{thread.path.split("/").at(-1)}{line ? ":" + Math.abs(line) : ""}</span>
                </span>
                <span>{first?.author && <b>{first.name || first.author} </b>}{plainText(first?.body ?? thread.text)}</span>
              </button>
            );
          }) : <p className="p-3 text-muted-foreground">{en("No unresolved threads")}</p>
        ) : visible.length ? (
          <VirtualizedList
            rows={visible}
            getRowKey={rowKey}
            activeRowKey={current && "file:" + current}
            scrollElement={viewport}
            estimateRowHeightPx={24}
            renderRow={(row) => {
              const indent = { paddingLeft: 10 + row.depth * 12 };
              if (!("file" in row)) {
                const folded = closed.has(row.path) && !filter.trim();
                return (
                  <button
                    type="button"
                    className="review-files-row"
                    aria-expanded={!folded}
                    style={indent}
                    onClick={() => close((paths) => {
                      const next = new Set(paths);
                      if (!next.delete(row.path)) next.add(row.path);
                      return next;
                    })}
                  >
                    {folded ? <ChevronRight /> : <ChevronDown />}
                    <span className="truncate">{row.name}</span>
                  </button>
                );
              }
              const { added, deleted } = readPatch(files.get(row.path)!);
              return (
                <button
                  type="button"
                  className="review-files-row"
                  aria-current={row.path === current || undefined}
                  data-path={row.path}
                  style={indent}
                  onClick={() => onFile(row.path)}
                >
                  <ChangeFileIcon path={row.path} tree />
                  <span className="truncate">{row.path.split("/").at(-1)}</span>
                  {discussed.has(row.path) && <MessageSquare className="review-files-mark" role="img" aria-label={en("Has unresolved threads")} />}
                  <DiffStat added={added} deleted={deleted} hideZero />
                  <span className="review-files-status" data-status={row.file.status}>{row.file.status}</span>
                </button>
              );
            }}
          />
        ) : <p className="p-3 text-muted-foreground">{en("No matching files")}</p>}
      </div>
    </aside>
  );
});
