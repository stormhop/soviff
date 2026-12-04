import { Delayer } from "monaco-editor/esm/vs/base/common/async.js";
import * as monaco from "monaco-editor";
import { loader } from "@monaco-editor/react";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
const delayer = Delayer.prototype;
const cancel = delayer.cancel;
delayer.cancel = function () {
  this.completionPromise?.catch((e: Error) => {
    if (e.name !== "Canceled" || e.message !== "Canceled") throw e;
  });
  cancel.call(this);
};
loader.config({ monaco });
self.MonacoEnvironment = {
  getWorker(_, label) {
    if (label === "json") return new JsonWorker();
    if (["less", "scss", "css"].includes(label)) return new CssWorker();
    if (["html", "handlebars", "razor"].includes(label))
      return new HtmlWorker();
    if (["typescript", "javascript"].includes(label)) return new TsWorker();
    return new EditorWorker();
  },
};
for (const defaults of [
  monaco.typescript.typescriptDefaults,
  monaco.typescript.javascriptDefaults,
]) {
  defaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSuggestionDiagnostics: true,
    noSyntaxValidation: true,
  });
  defaults.setCompilerOptions({
    ...defaults.getCompilerOptions(),
    jsx: monaco.typescript.JsxEmit.Preserve,
  });
}
function theme() {
  const dark = document.documentElement.classList.contains("dark");
  const name = dark ? "hunklo-dark" : "hunklo-light";
  const surface = getComputedStyle(document.documentElement).getPropertyValue("--editor-surface").trim()
    .replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, "#$1$1$2$2$3$3");
  monaco.editor.defineTheme(name, {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules: [],
    colors: { "editor.background": surface || (dark ? "#1e1e1e" : "#ffffff") },
  });
  monaco.editor.setTheme(name);
}
theme();
new MutationObserver(theme).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["class", "data-theme"],
});
export function observeLayout(
  node: HTMLElement,
  editor: { layout: (size: { width: number; height: number }) => void },
) {
  const layout = () => {
    if (node.clientWidth && node.clientHeight)
      editor.layout({ width: node.clientWidth, height: node.clientHeight });
  };
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(layout);
  });
  observer.observe(node);
  layout();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}
export const editorFont = (font: string, terminalFont: string) => font.trim() || terminalFont || "monospace";
export const chrome: monaco.editor.IEditorOptions = {
  lineHeight: 0,
  lineNumbersMinChars: 4,
  lineDecorationsWidth: 10,
  renderLineHighlight: "line",
  renderLineHighlightOnlyWhenFocus: true,
  overviewRulerBorder: false,
  hideCursorInOverviewRuler: true,
  smoothScrolling: true,
  cursorBlinking: "smooth",
  cursorSmoothCaretAnimation: "on",
  fontLigatures: false,
  roundedSelection: true,
  guides: { indentation: true, highlightActiveIndentation: false },
  stickyScroll: { enabled: false },
  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
};
export { monaco };
