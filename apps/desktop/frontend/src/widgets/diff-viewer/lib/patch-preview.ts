import type { Diff } from "../../../entities/diff/model/types";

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
