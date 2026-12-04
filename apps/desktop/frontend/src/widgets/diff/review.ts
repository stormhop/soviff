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
export function treeRows(paths: string[], closed: Set<string>) {
  const result: { path: string; folder: boolean; depth: number }[] = [],
    seen = new Set<string>();
  for (const path of [...paths].sort()) {
    const parts = path.split("/");
    for (let i = 0; i < parts.length; i++) {
      const entry = parts.slice(0, i + 1).join("/");
      if (!seen.has(entry)) {
        result.push({ path: entry, folder: i < parts.length - 1, depth: i });
        seen.add(entry);
      }
      if (closed.has(entry)) break;
    }
  }
  return result;
}
