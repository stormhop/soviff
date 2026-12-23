import type { Paragraph, PhrasingContent, Root, RootContent } from "mdast";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";

const plain = unified().use(remarkParse).use(remarkMath);
const gfm = unified().use(remarkParse).use(remarkGfm);
const inlineMarker = "\\textstyle ";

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

function isDollarText(raw: string, next: string) {
  return raw.startsWith("$") && !raw.startsWith("$$") &&
    (/^\$\s|\s\$$/.test(raw) || /^\$\d/.test(raw) && /\d/.test(next));
}

const latexMath = /\\\[((?:\\[^[\]]|[^\\])+?)\\\]|\\\(((?:\\[^()]|[^\\])+?)\\\)/g;
const openLatexMath = /\\(?:\[(?:\\[^[\]]|[^\\])*|\((?:\\[^()]|[^\\])*)\\?$/g;

const literalNodes = new Set(["code", "inlineCode", "math", "inlineMath", "html", "link", "linkReference", "image"]);

function literalRanges(text: string) {
  const ranges: [number, number][] = [];
  visit(plain.parse(text), node => {
    if (!literalNodes.has(node.type)) return;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
    if (node.type === "inlineMath" && isDollarText(text.slice(start, end), text.charAt(end))) return;
    ranges.push([start, end]);
  });
  return ranges;
}

function isEscaped(text: string, index: number) {
  let before = index;
  while (text[before - 1] === "\\") before--;
  return (index - before) % 2 === 1;
}

function findLatexMath(text: string, pattern: RegExp, ranges: [number, number][]) {
  const found: RegExpExecArray[] = [];
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const start = match.index;
    const end = start + match[0].length;
    if (isEscaped(text, start) || ranges.some(([from, to]) => from < end && to > start)) {
      pattern.lastIndex = start + 2;
      continue;
    }
    found.push(match);
  }
  return found;
}

function convertLatexMath(text: string, streaming: boolean) {
  if (!text.includes("\\(") && !text.includes("\\[")) return text;
  const ranges = literalRanges(text);
  if (streaming) {
    const open = findLatexMath(text, openLatexMath, ranges)[0];
    if (open && !/\n[ \t]*\n/.test(open[0])) text = text.slice(0, open.index);
  }
  const parts: string[] = [];
  let cursor = 0;
  for (const match of findLatexMath(text, latexMath, ranges)) {
    const display = match[1] !== undefined;
    const body = display ? match[1] : match[2];
    const end = match.index + match[0].length;
    const words = display ? /\p{L}{3,}/u : /\p{L}{4,}/u;
    if (!body.trim() || body.includes("$$") || words.test(body) && !/[\\^_=+<>]/.test(body)) continue;
    if (display ? text[end] === "(" : /\n[ \t]*\n/.test(body)) continue;
    const lines = body.split("\n");
    const math = lines.map((line, i) => (i ? line.replace(/^[ \t]*(?:>[ \t]?)*/, "") : line).trim()).join(" ").trim();
    parts.push(text.slice(cursor, match.index), "$$", display ? "" : inlineMarker, math, "$$", "\n".repeat(lines.length - 1));
    cursor = end;
  }
  return parts.join("") + text.slice(cursor);
}

function holdOpenMath(text: string) {
  if (text.split("$$").length % 2) return text;
  let node: Root | RootContent | undefined = plain.parse(text);
  while (node && "children" in node) node = node.children.at(-1) as RootContent | undefined;
  const start = node?.position?.start.offset;
  if (node?.type !== "math" || start === undefined || /\n[ \t>]*\$\$+[ \t]*\n*$/.test(text.slice(start))) return text;
  return text.slice(0, start);
}

const tableLine = /^[ \t]*\|/;
const openMarker = /^[ \t]*(?:-+|=+|`{1,2}|~{1,2}|#{1,6}|[*+]|\d+[.)])[ \t]*$/;

function holdOpenBlock(text: string) {
  const lines = text.split("\n");
  const last = lines[lines.length - 1];
  let end = lines.length - 1;
  if (last && !tableLine.test(last)) return openMarker.test(last) ? lines.slice(0, end).join("\n") : text;
  if (tableLine.test(lines[end - 1] ?? "") && !tableLine.test(lines[end - 2] ?? "")) end--;
  else if (!last) return text;
  return lines.slice(0, end).join("\n");
}

function closeOpenInline(text: string) {
  if (text.split("\n").filter((line) => /^[ \t>]*(?:```|~~~)/.test(line)).length % 2) return text;
  const start = text.lastIndexOf("\n") + 1;
  const line = text.slice(start).replace(/\[([^[\]]+)\]\([^()\s]*$/, "$1");
  const outside = line.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, (code) => " ".repeat(code.length));
  const tick = outside.search(/(?<![`\\])`(?!`)/);
  const prose = tick < 0 ? outside : outside.slice(0, tick);
  const bold = [...prose.matchAll(/(?<![*\\])\*\*(?!\*)/g)];
  let result = line;
  const close = (mark: string, index: number) => {
    const body = result.trimEnd();
    result = body.length <= index + mark.length ? result.slice(0, index) : body + mark + result.slice(body.length);
  };
  if (tick >= 0) close("`", tick);
  if (bold.length % 2) close("**", bold[bold.length - 1].index);
  return text.slice(0, start) + result;
}

export function prepareChatMarkdown(text: string, streaming = false) {
  const converted = convertLatexMath(text, streaming);
  return escapeTablePipes(streaming ? closeOpenInline(holdOpenBlock(holdOpenMath(converted))) : converted);
}

function escapeTablePipes(text: string) {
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
      if (isDollarText(raw, source.charAt(end.offset ?? source.length))) {
        parent.children[index] = { type: "text", value: raw, position: node.position };
      }
    });
    visit(tree, "paragraph", (paragraph, index, parent) => {
      if (!parent || index === undefined) return;
      const blocks: RootContent[] = [];
      let inline: PhrasingContent[] = [];
      const flush = () => {
        if (inline.some(child => child.type !== "text" || child.value.trim())) {
          blocks.push({ ...paragraph, children: inline } satisfies Paragraph);
        }
        inline = [];
      };
      for (const child of paragraph.children) {
        const offset = child.position?.start.offset;
        if (child.type !== "inlineMath" || offset === undefined || !source.startsWith("$$", offset) || child.value.startsWith(inlineMarker)) {
          inline.push(child);
          continue;
        }
        flush();
        blocks.push({
          type: "math",
          value: child.value,
          position: child.position,
          data: {
            hName: "pre",
            hChildren: [{
              type: "element",
              tagName: "code",
              properties: { className: ["language-math", "math-display"] },
              children: [{ type: "text", value: child.value }],
            }],
          },
        });
      }
      if (!blocks.length) return;
      flush();
      parent.children.splice(index, 1, ...blocks);
      return [SKIP, index + blocks.length];
    });
    visit(tree, "inlineMath", node => {
      if (!node.value.startsWith(inlineMarker)) return;
      node.value = node.value.slice(inlineMarker.length);
      if (node.data) node.data.hChildren = [{ type: "text", value: node.value }];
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
