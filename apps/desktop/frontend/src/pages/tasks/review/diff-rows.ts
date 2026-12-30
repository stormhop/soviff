import { parseEditDiff, type EditLine } from "../../../widgets/native-chat/transcript/lib/edit-diff";
import type { Thread } from "../ReviewDiscussion";
import { threadLocation } from "../thread-location";

export type FilePatch = { path: string; old: string; patch: string; status: string; collapsed?: boolean; tooLarge?: boolean; limited?: boolean };
export type CodeLine = Exclude<EditLine, { kind: "gap" }>;
type DisplayRow = { hunk: string } | { left?: number; right?: number };
export type Patch = { lines: EditLine[]; hunks: string[]; added: number; deleted: number; changed: Map<number, [number, number]> };
export type ReviewRow = { key: string; file: FilePatch } & (
  | { kind: "file" | "notice" | "end" }
  | { kind: "hunk"; text: string }
  | { kind: "code"; rows: DisplayRow[]; target?: number }
  | { kind: "thread"; thread: Thread; placed: boolean }
  | { kind: "draft"; draft: string }
);

const chunk = 16;

function byPath<Item>(items: Item[], path: (item: Item) => string) {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const group = groups.get(path(item));
    if (group) group.push(item);
    else groups.set(path(item), [item]);
  }
  return groups;
}

export function lineNumber(line: EditLine) {
  if (line.kind === "gap") return undefined;
  return line.kind === "del" ? -(line.oldLineNumber ?? 0) : line.newLineNumber;
}

export function changedRange(before: string, after: string): [[number, number], [number, number]] | undefined {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  let end = 0;
  while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const shared = before.slice(0, start).trim().length + (end ? before.slice(-end).trim().length : 0);
  if (shared * 3 < Math.max(before.trim().length, after.trim().length)) return;
  return [[start, before.length - end], [start, after.length - end]];
}

function changeRuns(lines: EditLine[], visit: (dels: [number, number], adds: [number, number]) => void) {
  for (let i = 0; i < lines.length; ) {
    if (lines[i].kind !== "del" && lines[i].kind !== "add") {
      i++;
      continue;
    }
    const start = i;
    while (lines[i]?.kind === "del") i++;
    const middle = i;
    while (lines[i]?.kind === "add") i++;
    visit([start, middle], [middle, i]);
  }
}

const parsed = new WeakMap<FilePatch, Patch>();
export function readPatch(file: FilePatch): Patch {
  const known = parsed.get(file);
  if (known) return known;
  const lines = file.patch ? parseEditDiff(file.patch) : [];
  const changed: Patch["changed"] = new Map();
  let added = 0;
  let deleted = 0;
  changeRuns(lines, ([from, middle], [, to]) => {
    deleted += middle - from;
    added += to - middle;
    if (middle - from !== to - middle) return;
    for (let i = from; i < middle; i++) {
      const pair = i + middle - from;
      const range = changedRange((lines[i] as CodeLine).text, (lines[pair] as CodeLine).text);
      if (!range) continue;
      changed.set(i, range[0]);
      changed.set(pair, range[1]);
    }
  });
  const patch = { lines, hunks: file.patch.match(/^@@.*$/gm) ?? [], added, deleted, changed };
  parsed.set(file, patch);
  return patch;
}

const displays = new WeakMap<Patch, { split?: DisplayRow[]; unified?: DisplayRow[] }>();
export function displayRows(patch: Patch, split: boolean): DisplayRow[] {
  const cache = displays.get(patch) ?? {};
  const mode = split ? "split" : "unified";
  if (cache[mode]) return cache[mode];
  const { lines, hunks } = patch;
  const rows: DisplayRow[] = [];
  let hunk = 0;
  if (lines.length && hunks.length) rows.push({ hunk: hunks[hunk++] });
  for (let i = 0; i < lines.length; i++) {
    const { kind } = lines[i];
    if (kind === "gap") rows.push({ hunk: hunks[hunk++] ?? "⋯" });
    else if (kind === "context") rows.push({ left: i, right: i });
    else if (!split) rows.push(kind === "del" ? { left: i } : { right: i });
    else {
      const start = i;
      while (lines[i]?.kind === "del") i++;
      const middle = i;
      while (lines[i]?.kind === "add") i++;
      for (let row = 0; row < Math.max(middle - start, i - middle); row++)
        rows.push({
          left: start + row < middle ? start + row : undefined,
          right: middle + row < i ? middle + row : undefined,
        });
      i--;
    }
  }
  displays.set(patch, { ...cache, [mode]: rows });
  return rows;
}

function findRow(patch: Patch, rows: DisplayRow[], number: number) {
  const { lines } = patch;
  const at = (index?: number) => (index === undefined ? undefined : (lines[index] as CodeLine));
  return rows.findIndex((row) => {
    if ("hunk" in row) return false;
    const left = at(row.left);
    const right = at(row.right);
    return number > 0 ? right?.newLineNumber === number : left?.oldLineNumber === -number;
  });
}

export function reviewRows(files: FilePatch[], options: {
  split: boolean;
  collapsed: ReadonlySet<string>;
  threads: Thread[];
  drafts: Record<string, { path: string; line: number }>;
  target?: { path: string; line?: number };
}): ReviewRow[] {
  const result: ReviewRow[] = [];
  const threads = byPath(options.threads, (thread) => thread.path);
  const drafts = byPath(Object.entries(options.drafts), ([, draft]) => draft.path);
  for (const file of files) {
    const id = file.path;
    result.push({ key: "file:" + id, kind: "file", file });
    if (options.collapsed.has(id)) {
      result.push({ key: "end:" + id, kind: "end", file });
      continue;
    }
    const patch = readPatch(file);
    const rows = displayRows(patch, options.split);
    const inserted = new Map<number, ReviewRow[]>();
    const place = (line: number | undefined, make: (placed: boolean) => ReviewRow) => {
      const index = line ? findRow(patch, rows, line) : -1;
      const at = index < 0 ? rows.length : index;
      const list = inserted.get(at) ?? [];
      list.push(make(index >= 0));
      inserted.set(at, list);
    };
    for (const thread of [...(threads.get(file.path) ?? []), ...(file.old && file.old !== file.path ? threads.get(file.old) ?? [] : [])])
      place(threadLocation(thread).line, (placed) => ({ key: "thread:" + thread.id, kind: "thread", file, thread, placed }));
    for (const [draft, { line }] of drafts.get(file.path) ?? [])
      place(line, () => ({ key: "draft:" + draft, kind: "draft", file, draft }));
    const { target } = options;
    const targeted = target?.line && (target.path === file.path || target.path === file.old) ? findRow(patch, rows, target.line) : -1;
    if (!rows.length) result.push({ key: "notice:" + id, kind: "notice", file });
    let from = 0;
    const flush = (to: number) => {
      if (to > from) result.push({ key: ["code", from, to, options.split, id].join(":"), kind: "code", file, rows: rows.slice(from, to) });
      from = to;
    };
    rows.forEach((row, index) => {
      if ("hunk" in row) {
        flush(index);
        result.push({ key: "hunk:" + index + ":" + id, kind: "hunk", file, text: row.hunk });
        from = index + 1;
        return;
      }
      if (index === targeted) {
        flush(index);
        result.push({ key: "target:" + id, kind: "code", file, rows: [row], target: target!.line });
        from = index + 1;
      } else if (index + 1 - from === chunk || inserted.has(index)) flush(index + 1);
      const extra = inserted.get(index);
      if (extra) result.push(...extra);
    });
    flush(rows.length);
    result.push(...(inserted.get(rows.length) ?? []));
    result.push({ key: "end:" + id, kind: "end", file });
  }
  return result;
}
