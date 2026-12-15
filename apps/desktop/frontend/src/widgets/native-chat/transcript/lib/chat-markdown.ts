import type { Root } from "mdast";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";

const plain = unified().use(remarkParse).use(remarkMath);
const gfm = unified().use(remarkParse).use(remarkGfm);

export type MarkdownPart = { id: string; text: string };

export function messageText(prefix: MarkdownPart[] | undefined, text: string) {
  if (!prefix) return text;
  return prefix.map(part => part.text).join("\n") + "\n" + text.replace(/^[\r\n]+/, "");
}

function tableSeparator(line: string) {
  if (!line.includes("|") || !line.includes("-")) return false;
  const cells = line.trim().replace(/^(?:>[ \t]*)*\|?|\|$/g, "").split("|");
  return cells.every(cell => /^:?-+:?$/.test(cell.trim()));
}

export function prepareChatMarkdown(text: string) {
  if (!text.includes("|") || (!text.includes("`") && !text.includes("](") && !text.includes("$"))) return text;
  const lines = text.split(/\r\n?|\n/);
  const rows = new Set<number>();
  for (let i = 1; i < lines.length; i++) {
    if (!tableSeparator(lines[i]) || !lines[i - 1].includes("|")) continue;
    rows.add(i);
    while (lines[i + 1]?.includes("|")) {
      i++;
      rows.add(i + 1);
    }
  }
  if (!rows.size) return text;

  const parts: string[] = [];
  let cursor = 0;
  visit(plain.parse(text), (node) => {
    if (node.type !== "inlineCode" && node.type !== "link" && node.type !== "image" && node.type !== "inlineMath") return;
    const pos = node.position;
    if (!pos || pos.start.line !== pos.end.line || !rows.has(pos.start.line)) return;
    const start = pos.start.offset;
    const end = pos.end.offset;
    if (start === undefined || end === undefined) return;
    const source = text.slice(start, end);
    if (!source.includes("|")) return;
    if (node.type === "inlineMath" && (/^\$\s|\s\$$/.test(source) || /^\$\d/.test(source))) return;
    parts.push(text.slice(cursor, start), source.replace(/\|/g, (_, index: number) => {
      let before = index;
      while (source[before - 1] === "\\") before--;
      if ((index - before) % 2) return "|";
      return node.type === "inlineMath" ? "\\vert{}" : "\\|";
    }));
    cursor = end;
    return SKIP;
  });
  return parts.length ? parts.join("") + text.slice(cursor) : text;
}

export function continuesTable(previous: string, next: string) {
  const first = next.replace(/^[\r\n]+/, "").split(/\r?\n/, 2);
  if (!first[0].includes("|") || !previous.slice(previous.lastIndexOf("\n") + 1).includes("|")) return false;
  if (first[1] && tableSeparator(first[1])) return false;
  const joined = prepareChatMarkdown(previous + "\n" + first[0]);
  return gfm.parse(joined).children.at(-1)?.type === "table";
}

export function chatMarkdown() {
  return (tree: Root, file: { value: string | Uint8Array }) => {
    const source = String(file.value);
    visit(tree, "inlineMath", (node, index, parent) => {
      if (!parent || index === undefined || !node.position) return;
      const { start, end } = node.position;
      const raw = source.slice(start.offset, end.offset);
      if (raw.startsWith("$") && !raw.startsWith("$$") &&
        (/^\$\s|\s\$$/.test(raw) || /^\$\d/.test(raw) && /\d/.test(source.charAt(end.offset ?? source.length)))) {
        parent.children[index] = { type: "text", value: raw, position: node.position };
      }
    });
    visit(tree, "html", (node, index, parent) => {
      if (parent && index !== undefined && /^<br\s*\/?>$/i.test(node.value)) {
        parent.children[index] = { type: "break", position: node.position };
      }
    });
    visit(tree, "table", (table, index, parent) => {
      const columns = table.children[0].children.length;
      for (let i = 1; i < table.children.length; i++) {
        const row = table.children[i];
        if (row.children.length > columns) {
          const last = row.children[columns - 1];
          for (const extra of row.children.splice(columns)) {
            last.children.push({ type: "text", value: " | " }, ...extra.children);
          }
        }
        if (columns < 2 || row.children.length !== 1 || !parent || index === undefined) continue;
        const pos = row.position;
        if (!pos || source.slice(pos.start.offset, pos.end.offset).includes("|")) continue;
        const tail = table.children.splice(i);
        parent.children.splice(index + 1, 0, {
          type: "paragraph",
          children: tail.flatMap((line, n) => [
            ...(n ? [{ type: "text" as const, value: "\n" }] : []),
            ...line.children.flatMap((cell, j) => [
              ...(j ? [{ type: "text" as const, value: " | " }] : []),
              ...cell.children,
            ]),
          ]),
        });
        break;
      }
    });
  };
}
