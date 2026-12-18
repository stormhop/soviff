import type { CSSProperties, ReactNode } from "react";
import type { HighlightToken } from "./types";

function tokenStyle(tok: HighlightToken): CSSProperties | undefined {
  const style: Record<string, string> = {};
  if (tok.dark) style["--shiki-dark"] = tok.dark;
  if (tok.light) style["--shiki-light"] = tok.light;
  if (tok.mocha) style["--shiki-mocha"] = tok.mocha;
  if (tok.fontStyle) {
    if (tok.fontStyle & 1) style.fontStyle = "italic";
    if (tok.fontStyle & 2) style.fontWeight = "600";
    if (tok.fontStyle & 4) style.textDecoration = "underline";
  }
  return Object.keys(style).length ? (style as CSSProperties) : undefined;
}

function renderSpan(tok: HighlightToken, content: string, key: number): ReactNode {
  if (!content) return null;
  const style = tokenStyle(tok);
  if (!style) return content;
  return (
    <span key={key} className="shiki-tok" style={style}>
      {content}
    </span>
  );
}

function tokensMatch(tokens: HighlightToken[], text: string): boolean {
  let len = 0;
  for (const tok of tokens) len += tok.content.length;
  if (len !== text.length) return false;
  let offset = 0;
  for (const tok of tokens) {
    if (!text.startsWith(tok.content, offset)) return false;
    offset += tok.content.length;
  }
  return true;
}

export function renderHighlightTokens(
  tokens: HighlightToken[] | undefined,
  fallbackText: string,
): ReactNode {
  if (!tokens || !tokensMatch(tokens, fallbackText)) return fallbackText;
  if (tokens.length === 0) return "";
  return tokens.map((tok, i) => renderSpan(tok, tok.content, i));
}

export function renderHighlightTokensWithRange(
  tokens: HighlightToken[] | undefined,
  fallbackText: string,
  rangeClass: string,
  range?: [number, number] | null,
): ReactNode {
  if (!range) return renderHighlightTokens(tokens, fallbackText);
  const [start, end] = range;
  if (start >= end) return renderHighlightTokens(tokens, fallbackText);
  if (!tokens || !tokensMatch(tokens, fallbackText)) {
    return (
      <>
        {fallbackText.slice(0, start)}
        <span className={rangeClass}>{fallbackText.slice(start, end)}</span>
        {fallbackText.slice(end)}
      </>
    );
  }
  const before: ReactNode[] = [];
  const inside: ReactNode[] = [];
  const after: ReactNode[] = [];
  let offset = 0;
  let key = 0;
  for (const tok of tokens) {
    const tokStart = offset;
    const tokEnd = offset + tok.content.length;
    offset = tokEnd;
    if (tokEnd <= start) {
      before.push(renderSpan(tok, tok.content, key++));
    } else if (tokStart >= end) {
      after.push(renderSpan(tok, tok.content, key++));
    } else {
      if (tokStart < start) {
        before.push(renderSpan(tok, tok.content.slice(0, start - tokStart), key++));
      }
      const sliceStart = Math.max(0, start - tokStart);
      const sliceEnd = Math.min(tok.content.length, end - tokStart);
      if (sliceEnd > sliceStart) {
        inside.push(renderSpan(tok, tok.content.slice(sliceStart, sliceEnd), key++));
      }
      if (tokEnd > end) {
        after.push(renderSpan(tok, tok.content.slice(end - tokStart), key++));
      }
    }
  }
  return (
    <>
      {before}
      <span className={rangeClass}>{inside}</span>
      {after}
    </>
  );
}
