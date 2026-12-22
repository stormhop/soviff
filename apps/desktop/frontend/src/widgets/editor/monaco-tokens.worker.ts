import { createHighlighterCore, type Grammar, type HighlighterCore } from "shiki/core";
import { createSyntaxEngine } from "../../shared/highlight/regex-engine";
import { LANG_LOADERS } from "../../shared/highlight/loaders";
import { encodeSemanticTokens, mapScopesToTokenType } from "./monaco-semantic-legend";

type StateStack = ReturnType<Grammar["tokenizeLine"]>["ruleStack"];

type WorkerToken = {
  start: number;
  length: number;
  type: number;
};

type Session = {
  lang: string;
  lines: string[];
  tokenized: number;
  ruleStacks: (StateStack | null)[];
  tokensByLine: (WorkerToken[] | null)[];
};

type RangeRequest = {
  type: "range";
  id: number;
  session: number;
  lang: string;
  code?: string;
  startLine: number;
  endLine: number;
};

type CloseRequest = {
  type: "close";
  session: number;
};

type WorkerRequest = RangeRequest | CloseRequest;

const MAX_LINE_LENGTH = 20_000;

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>();
const loadingLangs = new Map<string, Promise<boolean>>();
const sessions = new Map<number, Session>();

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [],
      langs: [],
      engine: createSyntaxEngine(),
    }).catch((error) => {
      highlighterPromise = null;
      throw error;
    });
  }
  return highlighterPromise;
}

async function ensureLanguage(lang: string): Promise<boolean> {
  if (loadedLangs.has(lang)) return true;
  const inflight = loadingLangs.get(lang);
  if (inflight) return inflight;
  if (!Object.prototype.hasOwnProperty.call(LANG_LOADERS, lang)) return false;
  const loader = LANG_LOADERS[lang];
  const promise = getHighlighter()
    .then(async (highlighter) => {
      const mod = await loader();
      await highlighter.loadLanguage(mod.default);
      loadedLangs.add(lang);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      loadingLangs.delete(lang);
    });
  loadingLangs.set(lang, promise);
  return promise;
}

function upsertSession(sessionId: number, lang: string, code?: string): Session | null {
  const existing = sessions.get(sessionId);
  if (code === undefined) return existing?.lang === lang ? existing : null;

  const nextLines = code.split(/\r\n|\r|\n/);
  const ruleStacks: (StateStack | null)[] = new Array(nextLines.length).fill(null);
  const tokensByLine: (WorkerToken[] | null)[] = new Array(nextLines.length).fill(null);

  let shared = 0;
  if (existing && existing.lang === lang) {
    const limit = Math.min(existing.tokenized, nextLines.length);
    while (
      shared < limit &&
      existing.lines[shared] === nextLines[shared] &&
      existing.tokensByLine[shared] !== null
    ) {
      ruleStacks[shared] = existing.ruleStacks[shared];
      tokensByLine[shared] = existing.tokensByLine[shared];
      shared++;
    }
  }

  const created: Session = { lang, lines: nextLines, tokenized: shared, ruleStacks, tokensByLine };
  sessions.set(sessionId, created);
  return created;
}

function tokenizeRange(
  grammar: Grammar,
  session: Session,
  startLine: number,
  endLine: number,
): Uint32Array {
  const targetEnd = Math.min(session.lines.length, Math.max(0, endLine));
  let lineIndex = session.tokenized;
  let prevStack: StateStack | null =
    lineIndex > 0 ? session.ruleStacks[lineIndex - 1] : null;

  for (; lineIndex < targetEnd; lineIndex++) {
    const lineText = session.lines[lineIndex];
    if (lineText.length > MAX_LINE_LENGTH) {
      session.tokensByLine[lineIndex] = [];
      session.ruleStacks[lineIndex] = prevStack ?? null;
      continue;
    }
    const tokenized = grammar.tokenizeLine(lineText, prevStack);
    prevStack = tokenized.ruleStack;
    session.ruleStacks[lineIndex] = tokenized.ruleStack;
    const lineTokens: WorkerToken[] = [];
    for (const token of tokenized.tokens) {
      const length = token.endIndex - token.startIndex;
      if (length <= 0) continue;
      const type = mapScopesToTokenType(token.scopes, lineText.slice(token.startIndex, token.endIndex));
      if (type >= 0) {
        lineTokens.push({ start: token.startIndex, length, type });
      }
    }
    session.tokensByLine[lineIndex] = lineTokens;
  }

  session.tokenized = lineIndex;
  const clampedStart = Math.max(0, Math.min(targetEnd, startLine));
  const lines: { line: number; tokens: readonly WorkerToken[] }[] = [];
  for (let line = clampedStart; line < targetEnd; line++) {
    const tokens = session.tokensByLine[line];
    if (tokens && tokens.length > 0) lines.push({ line, tokens });
  }
  return encodeSemanticTokens(lines);
}

workerScope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (message.type === "close") {
    sessions.delete(message.session);
    return;
  }
  try {
    const session = upsertSession(message.session, message.lang, message.code);
    if (!session || !(await ensureLanguage(message.lang))) {
      workerScope.postMessage({ id: message.id, session: message.session, data: null });
      return;
    }
    const highlighter = await getHighlighter();
    const grammar = highlighter.getLanguage(message.lang);
    const data = tokenizeRange(grammar, session, message.startLine, message.endLine);
    workerScope.postMessage(
      { id: message.id, session: message.session, data },
      [data.buffer],
    );
  } catch {
    sessions.delete(message.session);
    workerScope.postMessage({ id: message.id, session: message.session, data: null });
  }
};

const COMMON_LANGUAGES = ["typescript", "tsx", "javascript", "go", "python", "rust", "java", "css", "html", "json", "jsonc", "yaml", "toml", "bash", "markdown", "ini", "docker", "make", "sql"];

for (const lang of COMMON_LANGUAGES) void ensureLanguage(lang);
