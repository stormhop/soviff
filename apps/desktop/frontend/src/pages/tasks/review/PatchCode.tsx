import { memo, useMemo } from "react";
import { Plus } from "lucide-react";
import { renderHighlightTokensWithRange } from "../../../shared/highlight/render";
import { usePatchHighlight } from "../../../shared/highlight/use-patch-highlight";
import { msg as en } from "../../../shared/i18n/english";
import type { EditLine } from "../../../widgets/native-chat/transcript/lib/edit-diff";
import { displayRows, lineNumber, readPatch, type CodeLine, type FilePatch, type Patch, type ReviewRow } from "./diff-rows";

const block = 96;
const none: EditLine[] = [];
type CodeRows = Extract<ReviewRow, { kind: "code" }>["rows"];

const windows = new WeakMap<Patch, Map<number, EditLine[]>>();
function highlightWindow(patch: Patch, index?: number) {
  if (index === undefined) return { start: 0, lines: none };
  const start = Math.max(0, Math.floor(index / block) - 1) * block;
  let known = windows.get(patch);
  if (!known) windows.set(patch, (known = new Map()));
  let lines = known.get(start);
  if (!lines) known.set(start, (lines = patch.lines.slice(start, start + block * 3)));
  return { start, lines };
}

function firstIndex(rows: CodeRows, side: "left" | "right") {
  for (const row of rows) if (!("hunk" in row) && row[side] !== undefined) return row[side];
}

export const PatchCode = memo(function PatchCode({ file, rows, split, target, onComment }: {
  file: FilePatch;
  rows: CodeRows;
  split?: boolean;
  target?: number;
  onComment?: (file: FilePatch, line: number, row: CodeLine) => void;
}) {
  const patch = readPatch(file);
  const left = highlightWindow(patch, firstIndex(rows, "left"));
  const right = highlightWindow(patch, firstIndex(rows, "right"));
  const old = usePatchHighlight(left.lines, file.path);
  const current = usePatchHighlight(right.lines, file.path);
  function line(index: number | undefined, side?: "old" | "new") {
    if (index === undefined) return <div className="review-code-line" data-kind="none" />;
    const row = patch.lines[index] as CodeLine;
    const removed = row.kind === "del" || side === "old";
    const at = removed ? -(row.oldLineNumber ?? 0) : lineNumber(row);
    const source = removed ? old.tokens(index - left.start, row.kind) : current.tokens(index - right.start, row.kind);
    return (
      <div className="review-code-line" data-kind={row.kind} data-line={at} data-target={target !== undefined || undefined}>
        {side !== "new" && <span>{row.oldLineNumber}</span>}
        {side !== "old" && <span>{row.newLineNumber}</span>}
        <span>{row.kind === "del" ? "−" : row.kind === "add" ? "+" : ""}</span>
        {!!at && onComment && (row.kind === "del" || side !== "old") && (
          <button
            type="button"
            className="review-code-add"
            aria-label={en("Comment on line {{line}}", { line: Math.abs(at) })}
            onClick={() => onComment(file, at, row)}
          >
            <Plus />
          </button>
        )}
        <code>{renderHighlightTokensWithRange(source, row.text, "review-code-changed", patch.changed.get(index))}</code>
      </div>
    );
  }
  return rows.map((row, key) =>
    "hunk" in row ? null : split ? (
      <div key={key} className="review-code-pair">
        {line(row.left, "old")}
        {line(row.right, "new")}
      </div>
    ) : (
      <div key={key}>{line(row.right ?? row.left)}</div>
    ),
  );
});

export function ReviewSnippet({ path, patch }: { path: string; patch: string }) {
  const file = useMemo<FilePatch>(() => ({ path, old: path, patch, status: "" }), [path, patch]);
  const rows = useMemo(() => displayRows(readPatch(file), false).filter((row) => !("hunk" in row)).slice(-6), [file]);
  return (
    <div className="review-code" data-snippet>
      <PatchCode file={file} rows={rows} />
    </div>
  );
}
