import * as monaco from "monaco-editor";
import { fitsSyntaxCache } from "./monaco-syntax";

type Request = Promise<{ tokens?: unknown } | null | undefined>;

type ViewportTokens = {
  _provider: { has(model: monaco.editor.ITextModel): boolean };
  _debounceInformation: { get(): number; default(): number; update(): number };
  _tokenizeViewportNow(): void;
  _requestRange(model: monaco.editor.ITextModel, range: monaco.Range): Request;
};

const CHUNK_LINES = 1000;
const REFILL_DELAY_MS = 600;
const complete = new WeakMap<monaco.editor.ITextModel, string>();

export function keepSyntaxReady(editor: monaco.editor.ICodeEditor, theme: () => string | undefined) {
  const tokens = editor.getContribution("editor.contrib.viewportSemanticTokens") as unknown as ViewportTokens | null;
  if (!tokens?._requestRange) return;
  const tokenizeViewport = tokens._tokenizeViewportNow;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let filling: { model: monaco.editor.ITextModel; key: string } | undefined;

  const keyOf = (model: monaco.editor.ITextModel) => [theme(), model.getLanguageId(), model.getVersionId()].join(":");

  async function fill(model: monaco.editor.ITextModel, key: string) {
    if (filling?.model === model && filling.key === key) return;
    const run = { model, key };
    filling = run;
    const current = () => filling === run && !model.isDisposed() && editor.getModel() === model && keyOf(model) === key;
    try {
      for (let line = 1; current(); line += CHUNK_LINES) {
        const last = model.getLineCount();
        if (line > last) {
          complete.set(model, key);
          return;
        }
        const endLineNumber = Math.min(last, line + CHUNK_LINES - 1);
        const result = await tokens!._requestRange(
          model,
          new monaco.Range(line, 1, endLineNumber, model.getLineMaxColumn(endLineNumber)),
        );
        if (!result?.tokens) return;
      }
    } catch {
    } finally {
      if (filling === run) filling = undefined;
    }
  }

  tokens._debounceInformation = { get: () => 0, default: () => 0, update: () => 0 };
  tokens._tokenizeViewportNow = function () {
    const model = editor.getModel();
    if (!model || !tokens._provider.has(model)) return tokenizeViewport.call(tokens);
    const key = keyOf(model);
    if (complete.get(model) === key) return;
    tokenizeViewport.call(tokens);
    clearTimeout(timer);
    if (!fitsSyntaxCache(model)) { filling = undefined; return; }
    timer = setTimeout(() => {
      if (!model.isDisposed() && keyOf(model) === key) void fill(model, key);
    }, complete.has(model) ? REFILL_DELAY_MS : 0);
  };
  editor.onDidDispose(() => {
    clearTimeout(timer);
    filling = undefined;
  });
}
