export const SEMANTIC_TOKEN_TYPES = [
  "comment",
  "comment.line",
  "comment.block.documentation",
  "string",
  "string.regexp",
  "constant.character.escape",
  "constant.numeric",
  "constant.language",
  "constant.language.boolean",
  "constant.language.json",
  "constant.language.yaml",
  "variable",
  "variable.parameter",
  "variable.language",
  "variable.other.constant",
  "variable.other.property",
  "variable.other.readwrite",
  "variable.other.enummember",
  "support.type.property-name",
  "support.type.property-name.json",
  "support.type.property-name.css",
  "support.type.property-name.yaml",
  "support.type.property-name.toml",
  "support.type.primitive",
  "support.class.component",
  "support.function",
  "support.type",
  "support.constant",
  "keyword",
  "keyword.control",
  "keyword.operator",
  "storage.type",
  "storage.modifier",
  "entity.name.function",
  "entity.name.type",
  "entity.name.class",
  "entity.name.tag",
  "entity.name.tag.css",
  "entity.name.tag.yaml",
  "entity.other.attribute-name",
  "entity.other.attribute-name.class.css",
  "entity.other.attribute-name.id.css",
  "entity.other.attribute-name.pseudo-class.css",
  "punctuation.definition.tag",
  "punctuation.section.embedded",
  "meta.decorator",
  "meta.object-literal.key",
  "markup.heading",
  "markup.bold",
  "markup.italic",
  "markup.inline.raw",
  "markup.underline.link",
  "markup.quote",
] as const;

const TOKEN_TYPE_INDEX = new Map<string, number>(
  SEMANTIC_TOKEN_TYPES.map((scope, index) => [scope, index]),
);

export type EncodableSemanticLine = {
  line: number;
  tokens: readonly { start: number; length: number; type: number }[];
};

const jsIdentifier = /^variable\.other\.(?:readwrite(?:\.alias)?|object|constant)\.[jt]sx?$/;

export function mapScopesToTokenType(scopes: readonly string[], text?: string): number {
  if (scopes.some((scope) => scope.startsWith("markup.heading")) && !scopes.some((scope) => scope.startsWith("markup.inline.raw"))) {
    return TOKEN_TYPE_INDEX.get("markup.heading")!;
  }
  for (let i = scopes.length - 1; i >= 0; i--) {
    let candidate = scopes[i];
    if (text && jsIdentifier.test(candidate)) {
      if (/^[A-Z][A-Z_0-9]+$/.test(text)) return TOKEN_TYPE_INDEX.get("variable.other.constant")!;
      if (/^[A-Z]/.test(text)) return TOKEN_TYPE_INDEX.get("entity.name.type")!;
      return TOKEN_TYPE_INDEX.get("variable.other.readwrite")!;
    }
    while (candidate.length > 0) {
      const match = TOKEN_TYPE_INDEX.get(candidate);
      if (match !== undefined) return match;
      const dot = candidate.lastIndexOf(".");
      if (dot <= 0) break;
      candidate = candidate.slice(0, dot);
    }
  }
  return -1;
}

export function encodeSemanticTokens(lines: readonly EncodableSemanticLine[]): Uint32Array {
  const flat: { line: number; start: number; length: number; type: number }[] = [];
  for (const entry of lines) {
    if (entry.line < 0) continue;
    for (const token of entry.tokens) {
      if (
        token.start >= 0 &&
        token.length > 0 &&
        token.type >= 0 &&
        token.type < SEMANTIC_TOKEN_TYPES.length
      ) {
        flat.push({
          line: entry.line,
          start: token.start,
          length: token.length,
          type: token.type,
        });
      }
    }
  }
  flat.sort((a, b) => (a.line !== b.line ? a.line - b.line : a.start - b.start));
  const encoded: number[] = [];
  let prevLine = 0;
  let prevStart = 0;
  let prevEnd = 0;
  let hasPrev = false;
  for (const token of flat) {
    if (hasPrev && token.line === prevLine && token.start < prevEnd) continue;
    const deltaLine = token.line - prevLine;
    const deltaStart = deltaLine === 0 ? token.start - prevStart : token.start;
    encoded.push(deltaLine, deltaStart, token.length, token.type, 0);
    prevLine = token.line;
    prevStart = token.start;
    prevEnd = token.start + token.length;
    hasPrev = true;
  }
  return new Uint32Array(encoded);
}
