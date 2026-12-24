import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";

const parser = unified().use(remarkParse).use(remarkGfm);

export function markdownPreview(text: string): string {
  const parts: string[] = [];
  visit(parser.parse(text), (node) => {
    if (node.type === "text" || node.type === "inlineCode") parts.push(node.value);
    else if (node.type === "code") parts.push(" ", node.value);
    else if (["paragraph", "heading", "tableCell", "break"].includes(node.type)) parts.push(" ");
  });
  return parts.join("").replace(/\s+/g, " ").trim();
}
