import { marked } from "marked";

export function requiresMarkdownSource(ext: string, text: string) {
  if (ext === "mdx" || /^---[ \t]*\r?\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.test(text))
    return true;
  if (!text.includes("<")) return false;
  let html = false;
  marked.walkTokens(marked.lexer(text), (token) => {
    if (token.type === "html") html = true;
  });
  return html;
}
