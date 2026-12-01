import type { ReactNode } from "react";
import type { Line } from "../../../entities/diff/model/types";

const KEYWORDS = new Set([
  "func", "return", "if", "else", "for", "range", "type", "struct", "interface",
  "package", "import", "const", "var", "go", "defer", "map", "chan", "nil",
  "true", "false", "export", "function", "let", "new", "switch", "case",
  "break", "continue", "default", "from", "as", "await", "async", "typeof",
  "extends", "implements", "class", "constructor", "this", "super", "null",
  "undefined", "void", "private", "public", "protected", "readonly", "abstract",
  "declare", "enum", "try", "catch", "throw", "finally", "in", "of",
  "instanceof", "keyof", "never", "unknown", "boolean", "string", "number",
  "any", "static", "get", "set", "yield", "delete", "while", "do", "select",
  "fn", "pub", "use", "mut", "impl", "match", "trait", "def", "elif", "except",
  "with", "lambda", "pass", "None", "True", "False",
]);

const TOKEN_RE =
  /(\/\/.*$|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|\b[0-9]+(?:\.[0-9]+)?\b|\b[A-Z][A-Za-z0-9_]*\b|\b[a-z_][A-Za-z0-9_]*(?=\()|\b[a-z_][A-Za-z0-9_]*\b)/g;

export type IntralineRange = [number, number];

export function highlightCode(source: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  let key = 0;

  while ((match = TOKEN_RE.exec(source)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(source.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls = "";
    if (token.startsWith("//")) cls = "tk-com";
    else if (token[0] === '"' || token[0] === "`" || token[0] === "'") cls = "tk-str";
    else if (/^[0-9]/.test(token)) cls = "tk-num";
    else if (KEYWORDS.has(token)) cls = "tk-kw";
    else if (/^[A-Z]/.test(token)) cls = "tk-type";
    else if (source[match.index + token.length] === "(") cls = "tk-fn";

    if (cls) {
      nodes.push(
        <span key={key++} className={cls}>
          {token}
        </span>,
      );
    } else {
      nodes.push(token);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < source.length) {
    nodes.push(source.slice(lastIndex));
  }
  return nodes;
}

export function computeIntraline(
  oldText: string,
  newText: string,
): [IntralineRange | null, IntralineRange | null] {
  let p = 0;
  while (p < oldText.length && p < newText.length && oldText[p] === newText[p]) p++;
  let s = 0;
  while (
    s < oldText.length - p &&
    s < newText.length - p &&
    oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]
  ) {
    s++;
  }
  const ca = oldText.length - p - s;
  const cb = newText.length - p - s;
  if (p + s < 6) return [null, null];
  if (ca > oldText.length * 0.7 || cb > newText.length * 0.7) return [null, null];
  return [
    ca > 0 ? [p, oldText.length - s] : null,
    cb > 0 ? [p, newText.length - s] : null,
  ];
}

export function computeHunkIntraline(lines: Line[]): Map<Line, IntralineRange> {
  const ranges = new Map<Line, IntralineRange>();
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind !== "delete") {
      i++;
      continue;
    }
    const dels: Line[] = [];
    const adds: Line[] = [];
    while (i < lines.length && lines[i].kind === "delete") dels.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
    const count = Math.min(dels.length, adds.length);
    for (let j = 0; j < count; j++) {
      const [rOld, rNew] = computeIntraline(dels[j].text, adds[j].text);
      if (rOld) ranges.set(dels[j], rOld);
      if (rNew) ranges.set(adds[j], rNew);
    }
  }
  return ranges;
}

export function renderDiffCode(
  text: string,
  kind: string,
  range?: IntralineRange | null,
): ReactNode {
  if (!range) return highlightCode(text);
  const [start, end] = range;
  const cls = kind === "add" ? "x-add" : "x-del";
  return (
    <>
      {highlightCode(text.slice(0, start))}
      <span className={cls}>{highlightCode(text.slice(start, end))}</span>
      {highlightCode(text.slice(end))}
    </>
  );
}

export type DiffHunkGroup = {
  index: number;
  header: string;
  lines: Line[];
};

export function groupDiffHunks(lines: Line[]): DiffHunkGroup[] {
  const hunks: DiffHunkGroup[] = [];
  let current: DiffHunkGroup | null = null;
  for (const line of lines) {
    if (line.kind === "hunk") {
      current = { index: hunks.length, header: line.text, lines: [] };
      hunks.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (!hunks.length && lines.length) {
    hunks.push({ index: 0, header: "@@ -1,0 +1,0 @@", lines });
  }
  return hunks;
}

export type SplitPair = [Line | null, Line | null];

export function buildSplitPairs(lines: Line[]): SplitPair[] {
  const pairs: SplitPair[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.kind === "context" || cur.kind === "meta") {
      pairs.push([cur, cur]);
      i += 1;
      continue;
    }
    const dels: Line[] = [];
    const adds: Line[] = [];
    while (i < lines.length && lines[i].kind === "delete") dels.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
    if (!dels.length && !adds.length) {
      i += 1;
      continue;
    }
    const len = Math.max(dels.length, adds.length);
    for (let j = 0; j < len; j++) {
      pairs.push([dels[j] ?? null, adds[j] ?? null]);
    }
  }
  return pairs;
}
