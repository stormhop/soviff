import type { editor } from "monaco-editor";
import type { Anchor } from "../editor/DiffSurface";
export type Note = Anchor & {
  id: string;
  path: string;
  body: string;
  status: string;
  outdated: boolean;
};
export function formatNotes(notes: Note[]) {
  return notes
    .filter((n) => n.status !== "resolved")
    .map(
      (n) =>
        `### ${n.path} · ${n.side} · ${n.start}–${n.end}${n.outdated ? " (Outdated)" : ""}\n\n${n.text
          .split("\n")
          .map((line) => "> " + line)
          .join("\n")}\n\n${n.body}`,
    )
    .join("\n\n");
}

export function originalNotePosition(line: number, changes: readonly editor.ILineChange[]) {
  let offset = 0;
  for (const change of changes) {
    const { originalStartLineNumber: start, originalEndLineNumber: end,
      modifiedStartLineNumber: next, modifiedEndLineNumber: last } = change;
    if (!end) {
      if (line <= start) break;
      offset = last - start;
    } else {
      if (line < start) break;
      if (line <= end) return last ? next - 1 : next;
      offset = (last || next) - end;
    }
  }
  return line + offset;
}
