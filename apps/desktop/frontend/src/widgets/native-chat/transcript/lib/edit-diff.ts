export type EditLine =
  | { kind: "add" | "del" | "context"; text: string; oldLineNumber?: number; newLineNumber?: number }
  | { kind: "gap" };

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parseEditDiff(diff: string): EditLine[] {
  const lines: EditLine[] = [];
  let oldLine: number | undefined;
  let newLine: number | undefined;
  let sawHunk = false;
  let header = true;
  const rows = diff.replace(/\n$/, "").split("\n");
  for (const [index, raw] of rows.entries()) {
    if (raw.startsWith("diff --git ") || (raw.startsWith("--- ") && rows[index + 1]?.startsWith("+++ ") && rows[index + 2]?.startsWith("@@ "))) {
      header = true;
    }
    if (header && (raw.startsWith("diff --git") || raw.startsWith("index ") || raw.startsWith("--- ") || raw.startsWith("+++ "))) {
      continue;
    }
    if (raw.startsWith("\\ ")) continue;
    if (raw.startsWith("@@")) header = false;
    const hunk = HUNK.exec(raw);
    if (hunk) {
      if (sawHunk) lines.push({ kind: "gap" });
      sawHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (raw.startsWith("@@")) {
      if (lines.length) lines.push({ kind: "gap" });
      oldLine = undefined;
      newLine = undefined;
      continue;
    }
    if (raw.startsWith("+")) {
      lines.push({ kind: "add", text: raw.slice(1), newLineNumber: newLine });
      if (newLine !== undefined) newLine++;
    } else if (raw.startsWith("-")) {
      lines.push({ kind: "del", text: raw.slice(1), oldLineNumber: oldLine });
      if (oldLine !== undefined) oldLine++;
    } else {
      lines.push({
        kind: "context",
        text: raw.startsWith(" ") ? raw.slice(1) : raw,
        oldLineNumber: oldLine,
        newLineNumber: newLine,
      });
      if (oldLine !== undefined) oldLine++;
      if (newLine !== undefined) newLine++;
    }
  }
  return lines;
}

export function editLineNumber(line: EditLine): number | undefined {
  if (line.kind === "gap") return undefined;
  return line.kind === "del" ? line.oldLineNumber : (line.newLineNumber ?? line.oldLineNumber);
}

export function editGutterChars(lines: readonly EditLine[]): number {
  let max = 0;
  for (const line of lines) max = Math.max(max, editLineNumber(line) ?? 0);
  return max > 0 ? String(max).length + 1 : 0;
}

export function editBaseName(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}
