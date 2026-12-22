import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";

export type BlockLines = { startLine: number; endLine: number; from: number; to: number };

const lineBreaks = (text: string) => text.split("\n").length - 1;
const cache = new WeakMap<Node, BlockLines[]>();

export function blockLines(editor: Editor): BlockLines[] {
  const { doc } = editor.state;
  const known = cache.get(doc);
  if (known) return known;
  const source = editor.getMarkdown();
  const blocks: BlockLines[] = [];
  let cursor = 0;
  let line = 1;
  doc.forEach((node, offset) => {
    const text = editor.markdown?.serialize({ type: "doc", content: [node.toJSON()] }).trim() ?? "";
    const found = source.indexOf(text, cursor);
    const start = found < 0 ? cursor : found;
    line += lineBreaks(source.slice(cursor, start));
    const startLine = line;
    line += lineBreaks(text);
    cursor = start + text.length;
    blocks.push({ startLine, endLine: line, from: offset + 1, to: offset + node.nodeSize });
  });
  cache.set(doc, blocks);
  return blocks;
}
