const minChunk = 1000;
const listMarkers = String.raw`(?:(?:[-*+]|\d+[.)])[ \t]+)*`;
const fenceStart = new RegExp("^([ \\t]*)" + listMarkers + "(`{3,}(?=[^`]*$)|~{3,})");
const mathStart = new RegExp("^([ \\t]*)" + listMarkers + "(\\${2,})[^$]*$");
const sharedSyntax = /^[ \t>]*(?:\[[^\]\n]+\]:|<(?:!|\?|(?:pre|script|style|textarea)\b))/im;

export function splitMarkdown(text: string) {
  if (text.length < minChunk * 2 || sharedSyntax.test(text)) return [text];
  const chunks: string[] = [];
  let start = 0;
  let offset = 0;
  let blank = false;
  let latex = false;
  let fence: { mark: string; nested: boolean } | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (fence) {
      const close = line.trim();
      if (fence.nested && /^\S/.test(line)) break;
      if (close.length >= fence.mark.length && close === fence.mark[0].repeat(close.length)) fence = undefined;
    } else {
      if (blank && !latex && offset - start >= minChunk && /^[^\s>*+\-\d]/.test(line)) {
        chunks.push(text.slice(start, offset));
        start = offset;
      }
      const open = fenceStart.exec(line) ?? mathStart.exec(line);
      if (open) {
        const nested = open[0].slice(0, open[0].indexOf(open[2])) !== "";
        if (/^(?: {4}|\t)/.test(line)) break;
        fence = { mark: open[2], nested };
      } else {
        for (const [token] of line.matchAll(/\\./g)) {
          if (token === "\\[") latex = true;
          else if (token === "\\]") latex = false;
        }
      }
    }
    blank = !line.trim();
    offset += raw.length + 1;
  }
  chunks.push(text.slice(start));
  return chunks;
}
