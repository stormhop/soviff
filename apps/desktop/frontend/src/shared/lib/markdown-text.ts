const code = "(```[\\s\\S]*?(?:```|$)|~~~[\\s\\S]*?(?:~~~|$)|`[^`\\n]*`)";
const hidden = new RegExp(code + "|<!--[\\s\\S]*?(?:-->|$)", "g");
const summary = new RegExp(code + "|<summary>([\\s\\S]*?)</summary>|</?details[^>]*>|<br\\s*/?>", "gi");

export function readableMarkdown(text: string) {
  return text
    .replace(hidden, (_, code) => code ?? "")
    .replace(summary, (match, code, title) => code ?? (title ? "\n\n**" + title.replace(/<[^>]*>/g, "").trim() + "**\n\n" : /^<br/i.test(match) ? "  \n" : "\n\n"))
    .trim();
}

export function plainText(text: string) {
  return readableMarkdown(text)
    .replace(/^\s*(```|~~~).*$/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>+|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])[*_](?=\S)([^*_\n]*\S)[*_](?!\w)/g, "$1$2")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
