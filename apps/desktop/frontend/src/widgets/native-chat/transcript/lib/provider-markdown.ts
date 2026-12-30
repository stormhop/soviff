import { isWindowsAbsolute, portablePath } from "../../../../shared/lib/local-path";
import type { MemorySource } from "../../../../entities/session/model/types";
import remarkParse from "remark-parse";
import remarkMath from "remark-math";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";

const parser = unified().use(remarkParse).use(remarkMath);
const directive = /:{1,2}(codex-file-citation|browser-complete)\{((?:[ \t]*[\w-]+[ \t]*=[ \t]*"(?:[^"\\\r\n]|\\.)*")+[ \t]*)\}/g;
const visualization = /\uE200visualize\uE202(\{[^\uE200-\uE202\r\n]*\})\uE201/g;
export const visualizationScheme = "soviff-visualization:";
const memory = /^<oai-mem-citation>\s*<citation_entries>([^<]*)<\/citation_entries>\s*<rollout_ids>[^<]*<\/rollout_ids>\s*<\/oai-mem-citation>[ \t]*\r?$/gm;

function literal(value: string) {
  return value
    .replace(/[\\`*_{}<>!|~$&]/g, "\\$&")
    .replace(/[[\]()]/g, char => `&#${char.charCodeAt(0)};`);
}

function renderDirective(name: string, attrs: string) {
  const values = new Map<string, string>();
  for (const [, key, value] of attrs.matchAll(/([\w-]+)[ \t]*=[ \t]*"((?:[^"\\]|\\.)*)"/g)) {
    if (values.has(key)) return;
    values.set(key, value.replace(/\\(["\\])/g, "$1"));
  }
  if (name === "browser-complete") return literal(values.get("title") || "");
  const path = values.get("path");
  if (!path || /[\x00-\x1f]/.test(path) || path.startsWith("//")) return;
  const fileURL = /^file:\/\/\//i.test(path);
  if (!fileURL && !isWindowsAbsolute(path) && /^[a-z][\w+.-]*:/i.test(path)) return;
  try {
    const local = fileURL ? decodeURIComponent(path.slice(7)) : portablePath(path);
    const label = local.split("/").at(-1);
    if (!label || /[\x00-\x1f]/.test(local)) return;
    const href = (fileURL ? "file://" : "") + local.split("/").map(encodeURIComponent).join("/");
    return `[${literal(label)}](<${href}>)`;
  } catch {
    return;
  }
}

function renderVisualization(json: string) {
  try {
    const { path, title } = JSON.parse(json);
    if (typeof path !== "string" || !path || /[\x00-\x1f]/.test(path)) return;
    const label = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
    return `![${literal(label)}](<${visualizationScheme}${encodeURIComponent(path)}>)`;
  } catch {
    return;
  }
}

export function visualizationPath(url: string) {
  if (!url.startsWith(visualizationScheme)) return;
  try {
    return decodeURIComponent(url.slice(visualizationScheme.length));
  } catch {
    return;
  }
}

export function withoutVisualizations(text: string) {
  return text.replace(visualization, "").trim();
}

export function providerMarkdown(text: string, streaming = false) {
  const sources: MemorySource[] = [];
  if (streaming) {
    text = text.replace(/:{1,2}(?:codex-file-citation|browser-complete)\{[^}\r\n]*$/, "");
    text = text.replace(/\uE200(?:v[^\uE201\r\n]*)?$/, "");
    const marker = text.lastIndexOf("<oai-mem-citation>");
    if (marker >= 0 && !text.includes("</oai-mem-citation>", marker)) text = text.slice(0, marker);
  }
  if (!text.includes(":codex-file-citation{") && !text.includes(":browser-complete{") && !text.includes("<oai-mem-citation>") && !text.includes("\uE200visualize")) {
    return { text, sources };
  }
  const matches = [...text.matchAll(directive), ...text.matchAll(memory), ...text.matchAll(visualization)].sort((a, b) => a.index - b.index);
  if (!matches.length) return { text, sources };

  let index = 0;
  let cursor = 0;
  const parts: string[] = [];
  visit(parser.parse(text), node => {
    if (node.type === "link" || node.type === "linkReference" || node.type === "image") return SKIP;
    if (node.type !== "text" && node.type !== "html") return;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
    while (index < matches.length && matches[index].index < end) {
      const match = matches[index++];
      if (match.index < start || match.index < cursor || text[match.index - 1] === "\\") continue;
      let replacement: string | undefined;
      if (node.type === "html" && match.index === start && match[0].startsWith("<")) {
        const entries = match[1].trim().split(/\r?\n/).map(line => /^(.+:\d+(?:-\d+)?)\|note=\[(.*)\]$/.exec(line));
        if (entries.some(entry => !entry)) continue;
        for (const entry of entries) sources.push({ location: entry![1], note: entry![2] });
        replacement = "";
      } else if (node.type === "text" && match[0].startsWith("\uE200")) {
        replacement = renderVisualization(match[1]);
        if (!replacement) continue;
      } else if (node.type === "text" && match[2] && text[match.index - 1] !== ":") {
        replacement = renderDirective(match[1], match[2]);
        if (!replacement) continue;
      } else continue;
      parts.push(text.slice(cursor, match.index), replacement);
      cursor = match.index + match[0].length;
    }
  });
  return { text: parts.join("") + text.slice(cursor), sources };
}
