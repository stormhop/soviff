import { DefaultLinesDiffComputer } from "monaco-editor/esm/vs/editor/common/diff/defaultLinesDiffComputer/defaultLinesDiffComputer.js";

export type PreviewBlock = {
  kind: "same" | "changed" | "fold";
  original: string;
  modified: string;
  left: number;
  right: number;
  removed: number;
  added: number;
};

export function previewLines(original: string, modified: string, collapse: boolean) {
  const before = original.split(/\r\n|\n|\r/);
  const after = modified.split(/\r\n|\n|\r/);
  const { changes, hitTimeout } = new DefaultLinesDiffComputer().computeDiff(before, after, {
    maxComputationTimeMs: 120,
    ignoreTrimWhitespace: true,
    computeMoves: false,
  });
  if (hitTimeout) return;
  const blocks: PreviewBlock[] = [];
  let left = 0;
  let right = 0;
  const append = (kind: PreviewBlock["kind"], removed: number, added = removed) => {
    if (!removed && !added) return;
    blocks.push({
      kind,
      left: left + 1,
      right: right + 1,
      removed,
      added,
      original: kind === "fold" ? "" : before.slice(left, left + removed).join("\n"),
      modified: kind === "fold" ? "" : after.slice(right, right + added).join("\n"),
    });
    left += removed;
    right += added;
  };
  const same = (length: number) => {
    const top = left === 0 && right === 0 ? 0 : 3;
    const bottom = right + length === after.length && left + length === before.length ? 0 : 3;
    const hidden = length - top - bottom;
    if (!collapse || !changes.length || hidden < 6) return append("same", length);
    append("same", top);
    append("fold", hidden);
    append("same", bottom);
  };
  for (const { original: a, modified: b } of changes) {
    same(a.startLineNumber - 1 - left);
    append("changed", a.endLineNumberExclusive - a.startLineNumber, b.endLineNumberExclusive - b.startLineNumber);
  }
  same(after.length - right);
  return blocks;
}
