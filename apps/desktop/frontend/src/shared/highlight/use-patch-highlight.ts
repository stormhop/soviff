import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useHighlightedLines } from "./client";
import { detectLanguageFromPath } from "./languages";
import type { HighlightLine } from "./types";

type PatchLine = { kind: "gap" } | { kind: "add" | "del" | "context"; text: string };
type Highlighted = { lines: PatchLine[]; start: number; rows: HighlightLine[] };
const blockSize = 96;

function useLastHighlight(lines: PatchLine[], start: number, rows: HighlightLine[] | null) {
  const last = useRef<Highlighted | undefined>(undefined);
  useLayoutEffect(() => {
    if (rows) last.current = { lines, start, rows };
  }, [lines, start, rows]);
  if (rows) return { start, rows };
  return last.current?.lines === lines ? last.current : undefined;
}

export function usePatchHighlight(lines: PatchLine[], path: string) {
  const [block, setBlock] = useState(0);
  const onVisibleIndex = useCallback((index: number) => setBlock(Math.floor(index / blockSize)), []);
  const start = lines.length <= blockSize * 3 ? 0 : Math.max(0, block - 1) * blockSize;
  const [after, before] = useMemo(() => {
    const rows = lines.slice(start, start + blockSize * 3);
    const code = (skip: "add" | "del") =>
      rows
        .map((row) => (row.kind === "gap" || row.kind === skip || row.text.length > 2000 ? "" : row.text))
        .join("\n");
    return [code("del"), rows.some((row) => row.kind === "del") ? code("add") : ""];
  }, [lines, start]);
  const lang = detectLanguageFromPath(path);
  const added = useLastHighlight(lines, start, useHighlightedLines(after, lang));
  const removed = useLastHighlight(lines, start, useHighlightedLines(before, lang));
  function tokens(index: number, kind: string) {
    const source = kind === "del" ? removed : added;
    return source?.rows[index - source.start];
  }
  return { tokens, onVisibleIndex };
}
