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
