import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  MessageSquare,
  Pencil,
} from "lucide-react";
import { InlineLineEditor } from "../../../features/inline-edit/ui/InlineLineEditor";

export type Line = { kind: string; text: string; old: number; new: number };
export type Diff = {
  lines: Line[];
  hash: string;
  binary: boolean;
  metadata?: string[];
  added: number;
  deleted: number;
  canEdit?: boolean;
};
export type Comment = {
  id: string;
  path: string;
  line: number;
  side: string;
  body: string;
  quote: string;
  hash: string;
  resolved: boolean;
};
function Highlight({ text }: { text: string }) {
  if (text.length > 12000) return <>{text}</>;
  return (
    <>
      {text
        .split(
          /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|\b(?:const|let|var|func|function|return|if|else|import|from|export|type|interface|struct|package|true|false|null|nil|async|await|new|class|public|private|def|self)\b|\b\d+\b)/g,
        )
        .map((part, i) => (
          <span
            key={i}
            className={
              /^["'`]/.test(part)
                ? "token-string"
                : /^\d/.test(part)
                  ? "token-number"
                  : /^(const|let|var|func|function|return|if|else|import|from|export|type|interface|struct|package|true|false|null|nil|async|await|new|class|public|private|def|self)$/.test(
                        part,
                      )
                    ? "token-keyword"
                    : undefined
            }
          >
            {part}
          </span>
        ))}
    </>
  );
}
function splitRows(
  lines: Line[],
): { left?: Line; right?: Line; hunk?: Line }[] {
  const rows: { left?: Line; right?: Line; hunk?: Line }[] = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (l.kind === "hunk" || l.kind === "meta") {
      rows.push({ hunk: l });
      i++;
      continue;
    }
    if (l.kind === "context") {
      rows.push({ left: l, right: l });
      i++;
      continue;
    }
    const old: Line[] = [],
      next: Line[] = [];
    while (i < lines.length && lines[i].kind === "delete") old.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") next.push(lines[i++]);
    if (!old.length && !next.length) {
      i++;
      continue;
    }
    for (let j = 0; j < Math.max(old.length, next.length); j++)
      rows.push({ left: old[j], right: next[j] });
  }
  return rows;
}

const prefixes: Record<string, string> = {
  add: "+",
  delete: "-",
  context: " ",
};

export function patchPreview(diff: Diff) {
  if (diff.binary) return "Binary file changed.";
  if (!diff.lines.length)
    return diff.metadata?.join("\n") || "No text changes.";
  let text = diff.metadata?.length ? diff.metadata.join("\n") + "\n" : "";
  for (const line of diff.lines) {
    const next = (prefixes[line.kind] || "") + line.text + "\n";
    if (text.length + next.length > 8000)
      return (
        text + next.slice(0, 8000 - text.length) + "\n[Diff excerpt truncated]"
      );
    text += next;
  }
  return text.replace(/\n$/, "");
}

type Props = {
  diff: Diff;
  layout: string;
  before: string;
  after: string;
  busy: boolean;
  comments: Comment[];
  startComment: (line: Line, side: string) => void;
  showComment: (id: string) => void;
  editContext?: {
    repo: string;
    mode: string;
    base?: string;
    head?: string;
    path: string;
    onSaved: (message: string) => void;
  };
  editTarget?: { repo: string; mode: string; path: string; start: number; rangeEnd: number; blankLine: boolean } | null;
  setEditTarget?: (target: { repo: string; mode: string; path: string; start: number; rangeEnd: number; blankLine: boolean } | null) => void;
};

type Row = { left?: Line; right?: Line; hunk?: Line; unified?: Line };
const pageSize = 240;

export function DiffView({
  diff,
  layout,
  before,
  after,
  busy,
  comments,
  startComment,
  showComment,
  editContext,
  editTarget,
  setEditTarget,
}: Props) {
  const rows: Row[] = useMemo(
    () =>
      layout === "split"
        ? splitRows(diff.lines)
        : diff.lines.map((l) =>
            l.kind === "hunk" || l.kind === "meta"
              ? { hunk: l }
              : { unified: l },
          ),
    [diff, layout],
  );
  const hunks = useMemo(
    () => rows.flatMap((row, i) => (row.hunk?.kind === "hunk" ? [i] : [])),
    [rows],
  );
  const [offset, setOffset] = useState(0);
  const pageCount = Math.ceil(rows.length / pageSize);
  const page = Math.min(Math.floor(offset / pageSize), pageCount - 1);
  const pageStart = page * pageSize;
  const visibleRows = rows.slice(pageStart, (page + 1) * pageSize);
  const editableRow = (row: Row) => {
    const line = row.unified || row.right;
    return line && line.new > 0 && (line.kind === "add" || line.kind === "context") ? line : undefined;
  };
  const primaryEditRow = (() => {
    if (!editContext || !diff.canEdit) return -1;
    const additions = visibleRows.findIndex((row) => editableRow(row)?.kind === "add");
    if (additions >= 0) return pageStart + additions;
    const first = visibleRows.findIndex((row) => editableRow(row));
    return first >= 0 ? pageStart + first : -1;
  })();
  const table = useRef<HTMLDivElement>(null);
  const activeHunk = hunks.reduce(
    (found, row, i) => (row <= offset ? i : found),
    0,
  );
  useEffect(() => {
    const scroller = table.current?.closest(".diff-scroll");
    const target = table.current?.querySelector<HTMLElement>(
      `[data-row="${offset}"]`,
    );
    if (scroller && target) {
      const toolbar = scroller.querySelector(".diff-navigator");
      const delta =
        target.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        (toolbar?.clientHeight || 0);
      scroller.scrollTop = offset === 0 ? 0 : scroller.scrollTop + delta;
    }
  }, [offset, layout]);
  const byLine = new Map<string, Comment[]>();
  for (const c of comments) {
    if (c.resolved || c.hash !== diff.hash) continue;
    const key = c.side + c.line;
    const list = byLine.get(key) || [];
    list.push(c);
    byLine.set(key, list);
  }
  function number(l: Line | undefined, side: "old" | "new") {
    const n = l?.[side];
    return (
      <button
        className="line-number"
        disabled={!n || busy}
        aria-label={n ? `Comment on ${side} line ${n}` : "No line"}
        onClick={() => l && startComment(l, side)}
      >
        <span>{n || ""}</span>
        <MessageSquare size={12} />
      </button>
    );
  }
  function rangeEnd(rowIndex: number, start: number) {
    let end = start;
    for (let i = rowIndex + 1; i < Math.min(rows.length, (page + 1) * pageSize); i++) {
      const row = rows[i];
      if (row.hunk) break;
      const line = row.unified || row.right;
      if (line && (line.kind === "add" || line.kind === "context") && line.new > 0)
        end = Math.max(end, line.new);
    }
    return Math.min(start + 199, end);
  }
  function cell(l: Line | undefined, side: "old" | "new" | "both", rowIndex: number) {
    const notes = l
      ? [
          ...(side !== "new" ? byLine.get("old" + l.old) || [] : []),
          ...(side !== "old" ? byLine.get("new" + l.new) || [] : []),
        ]
      : [];
    return (
      <div className={`code-cell ${l?.kind || "blank"}`}>
        {side !== "new" && number(l, "old")}
        {side !== "old" && number(l, "new")}
        <span className="sign">{l && prefixes[l.kind]}</span>
        <code>{l && <Highlight text={l.text} />}</code>
        {editContext && diff.canEdit && l && (l.kind === "add" || l.kind === "context") && l.new > 0 && side !== "old" && (
          <button className={`working-line-edit ${rowIndex === primaryEditRow ? "is-primary" : ""}`} data-testid="edit-working-line" aria-label={`Edit working line ${l.new}`} disabled={busy} onClick={() => setEditTarget?.({ repo: editContext.repo, mode: editContext.mode, path: editContext.path, start: l.new, rangeEnd: rangeEnd(rowIndex, l.new), blankLine: l.text === "" || l.text === "\r" })}>
            <Pencil size={12} />
          </button>
        )}
        {notes.length > 0 && (
          <button
            className="inline-count"
            aria-label="Show line comments"
            onClick={() => showComment(notes[0].id)}
          >
            <MessageSquare size={11} />
            {notes.length}
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="diff-navigator">
        <span className="revision-labels">
          <span>{before}</span> → <span>{after}</span>
        </span>
        {hunks.length > 1 ? (
          <label className="hunk-jump">
            <ChevronsUpDown size={12} />
            <select
              aria-label="Jump to hunk"
              value={hunks[activeHunk]}
              onChange={(e) => setOffset(Number(e.target.value))}
            >
              {hunks.map((index, i) => (
                <option key={index} value={index}>
                  Hunk {i + 1} of {hunks.length}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="hunk-total">
            {hunks.length === 1 ? "1 hunk" : "File metadata"}
          </span>
        )}
        {pageCount > 1 && (
          <div className="diff-pages">
            <button
              className="icon-button"
              aria-label="Previous diff page"
              disabled={!page}
              onClick={() => setOffset((page - 1) * pageSize)}
            >
              <ChevronLeft size={14} />
            </button>
            <span>
              {page + 1} / {pageCount}
            </span>
            <button
              className="icon-button"
              aria-label="Next diff page"
              disabled={page + 1 >= pageCount}
              onClick={() => setOffset((page + 1) * pageSize)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>
      <div className={`diff-table ${layout}`} ref={table}>
        {rows.slice(page * pageSize, (page + 1) * pageSize).map((row, i) => {
          const index = page * pageSize + i;
          const workingLine = row.unified || row.right;
          const editor = editTarget && editContext && editTarget.repo === editContext.repo && editTarget.mode === editContext.mode && editTarget.path === editContext.path && workingLine?.new === editTarget.start && setEditTarget && (
            <InlineLineEditor
              key={`editor-${editTarget.start}`}
              repo={editContext.repo}
              mode={editContext.mode}
              base={editContext.base}
              head={editContext.head}
              path={editContext.path}
              hash={diff.hash}
              start={editTarget.start}
              rangeEnd={editTarget.rangeEnd}
              blankLine={editTarget.blankLine}
              onCancel={() => setEditTarget(null)}
              onSaved={editContext.onSaved}
            />
          );
          if (row.hunk)
            return <div className="hunk" key={index} data-row={index}>{row.hunk.text}</div>;
          if (row.unified)
            return <Fragment key={index}><div className="unified-row" data-row={index}>{cell(row.unified, "both", index)}</div>{editor}</Fragment>;
          return (
            <Fragment key={index}><div className="split-row" data-row={index}>
              {cell(row.left, "old", index)}
              {cell(row.right, "new", index)}
            </div>{editor}</Fragment>
          );
        })}
      </div>
    </>
  );
}
