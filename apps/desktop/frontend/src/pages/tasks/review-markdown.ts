import type { Element, Root } from "hast";
import { visit } from "unist-util-visit";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema, type Options } from "rehype-sanitize";
import type { PluggableList } from "unified";
import { msg } from "../../shared/i18n/english";

const markup =
  /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)|<!--[\s\S]*?(?:-->|$)|<details\b[^>]*>|<\/summary\s*>|<\/details\s*>|(?:^|\n)([> \t]*)\w*Error:[^\n]*(?:\n\2[ \t]+at [^\n]+)+/gi;

export function reviewMarkdown(text: string, collapse = false) {
  const bot = collapse || /coderabbit[_-]|coderabbitai/i.test(text);
  return text
    .replace(markup, (match, code, stackPrefix, offset: number) => {
      if (code) return code;
      if (stackPrefix !== undefined) {
        if (!bot) return match;
        const trace = match.replace(/^\n/, "");
        return "\n" + stackPrefix + "~~~\n" + trace + "\n" + stackPrefix + "~~~";
      }
      if (match.startsWith("<!--")) return "";
      if (/^<details/i.test(match)) return bot ? "<details>" : match;
      const line = text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);
      const quote = line.match(/^(?:[ \t]*>[ \t]?)+/)?.[0] ?? "";
      const blank = "\n" + quote + "\n" + quote;
      return /^<\/summary/i.test(match) ? match + blank : blank + match + blank;
    })
    .trim();
}

const safe: Options = {
  ...defaultSchema,
  strip: ["script", "iframe", "style", "svg", "object", "embed", "template", "form"],
  attributes: {
    ...defaultSchema.attributes,
    "*": ["align", "dir", "open", "colSpan", "rowSpan", "start"],
    input: [["type", "checkbox"], "disabled", "checked"],
    img: ["src", "alt", "height", "width"],
    a: ["href"],
  },
};

function textOf(node: Element): string {
  return node.children
    .map((child) => (child.type === "text" ? child.value : child.type === "element" ? textOf(child) : ""))
    .join("");
}

const alerts = {
  NOTE: () => msg("Note"),
  TIP: () => msg("Tip"),
  IMPORTANT: () => msg("Important"),
  WARNING: () => msg("Warning"),
  CAUTION: () => msg("Caution"),
};

function botImage(node: Element): Element | undefined {
  if (node.tagName === "img" && String(node.properties.src).startsWith("https://storage.googleapis.com/coderabbit_public_assets/")) return node;
  if (!["sub", "sup", "picture"].includes(node.tagName)) return;
  const children = node.children.filter((child) => child.type === "element" && child.tagName !== "source");
  const child = children.length === 1 ? children[0] : null;
  if (child?.type === "element" && !textOf(node).trim()) return botImage(child);
}

const severity = /^(?:[🟡🟠🔴🟢🔵⚠️🔺⚪🟣✍️🛠️\s]*)(Critical|Major|Minor|Trivial|Nitpick|High|Moderate|Low)\b/iu;

function reviewFormatting() {
  return (tree: Root) => {
    visit(tree, "element", (node, index, parent) => {
      const image = botImage(node);
      if (!image || index === undefined || !parent) return;
      const label = String(image.properties.alt || "").trim();
      if (!label) {
        parent.children[index] = { type: "text", value: "" };
        return;
      }
      const level = severity.exec(label)?.[1]?.toLowerCase();
      node.tagName = "span";
      node.properties = { className: ["review-finding"], ...(level && { dataSeverity: level }) };
      node.children = [{ type: "text", value: label }];
    });
    visit(tree, "element", (node) => {
      if (node.tagName === "blockquote") {
        const first = node.children.find((child) => child.type === "element");
        const text = first?.children[0];
        if (text?.type !== "text") return;
        const tag = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/.exec(text.value);
        if (!tag) return;
        const name = tag[1] as keyof typeof alerts;
        text.value = text.value.slice(tag[0].length);
        node.properties.dataAlert = name;
        node.children.unshift({
          type: "element",
          tagName: "strong",
          properties: {},
          children: [{ type: "text", value: alerts[name]() }],
        });
      }
      if (!["p", "summary", "strong", "em"].includes(node.tagName)) return;
      const title = textOf(node).trim();
      const level = severity.exec(title);
      if (node.tagName === "summary") {
        const first = node.children[0];
        if (first?.type === "text") first.value = first.value.trimStart();
        if (node.children.some((c) => c.type === "element" && c.properties.dataSeverity)) return;
      }
      if (level && title.length < 190 && (node.tagName !== "p" || /[·•|]/.test(title))) {
        node.properties.dataSeverity = level[1].toLowerCase();
        if (
          node.tagName === "p" &&
          !title.includes("\n") &&
          node.children.every(
            (part) =>
              part.type === "text" ||
              (part.type === "element" &&
                ["em", "strong"].includes(part.tagName) &&
                part.children.every((c) => c.type === "text")),
          )
        ) {
          node.children = title.split(/\s+[·•|]\s+/u).map((tag) => ({
            type: "element",
            tagName: "span",
            properties: { className: ["review-finding"] },
            children: [{ type: "text", value: tag }],
          }));
        }
      }
    });
  };
}

export const reviewPlugins: PluggableList = [rehypeRaw, [rehypeSanitize, safe], reviewFormatting];
