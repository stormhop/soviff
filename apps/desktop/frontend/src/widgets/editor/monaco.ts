import "./monaco-language";
import { Delayer } from "monaco-editor/esm/vs/base/common/async.js";
import { setHoverDelegateFactory } from "monaco-editor/esm/vs/base/browser/ui/hover/hoverDelegateFactory.js";
import { BrowserClipboardService } from "monaco-editor/esm/vs/platform/clipboard/browser/clipboardService.js";
import { WorkbenchHoverDelegate } from "monaco-editor/esm/vs/platform/hover/browser/hover.js";
import { StandaloneServices } from "monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js";
import * as monaco from "monaco-editor";
import { loader } from "@monaco-editor/react";
import { nativeWindow } from "../../app/platform";
import { installNativeClipboard } from "./monaco-clipboard";
import { installWebKitWheelClassifier } from "./monaco-wheel-scroll";
import { registerExtraLanguages, registerSemanticSyntaxOverlay } from "./monaco-syntax";
import { keepSyntaxReady } from "./viewport-syntax";
import { buildMonacoThemeData, type ThemeVariant } from "./monaco-theme";
import { knownTheme } from "../../shared/lib/app-themes";
import { codeThemes, loadCodeTheme, type CodeTheme } from "../../shared/highlight/themes";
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
BrowserClipboardService.prototype.installWebKitWriteTextWorkaround = function () {
  if (nativeWindow) installNativeClipboard.call(this);
};
installWebKitWheelClassifier();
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
    onlyVisible: true,
  });
  defaults.setCompilerOptions({
    ...defaults.getCompilerOptions(),
    jsx: monaco.typescript.JsxEmit.Preserve,
  });
  defaults.setModeConfiguration({
    diagnostics: false,
    definitions: false,
    references: false,
    documentSymbols: false,
    hovers: false,
    inlayHints: false,
    documentHighlights: false,
    codeActions: false,
  });
}
registerExtraLanguages(monaco);
monaco.languages.setLanguageConfiguration("markdown", { colorizedBracketPairs: [] });
registerSemanticSyntaxOverlay(monaco)();
monaco.editor.onDidCreateEditor((editor) => keepSyntaxReady(editor, () => activeTheme));
function toHexColor(value: string, fallback: string) {
  const trimmed = value.trim();
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return trimmed.replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, "#$1$1$2$2$3$3");
  }
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(trimmed)) {
    return trimmed;
  }
  const rgb = trimmed.match(/^rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)/i);
  if (rgb) {
    return (
      "#" +
      [rgb[1], rgb[2], rgb[3]]
        .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0"))
        .join("")
    );
  }
  return fallback;
}

let activeTheme: ThemeVariant | undefined;
let requestedTheme: ThemeVariant | undefined;
const loadedThemes = new Map<ThemeVariant, CodeTheme>(Object.entries(codeThemes) as [ThemeVariant, CodeTheme][]);
function theme() {
  const root = document.documentElement;
  const light = !root.classList.contains("dark");
  const variant = knownTheme(light ? "light" : "dark", root.dataset.theme);
  requestedTheme = variant;
  if (variant === activeTheme) return;
  const codeTheme = loadedThemes.get(variant);
  if (!codeTheme) {
    void loadCodeTheme(variant).catch(() => codeThemes[light ? "light" : "dark"]).then((loaded) => {
      loadedThemes.set(variant, loaded);
      if (requestedTheme === variant) theme();
    });
    return;
  }
  const name = "soviff-" + variant;
  const styles = getComputedStyle(root);
  const color = (token: string, fallback: string) => toHexColor(styles.getPropertyValue(token), fallback);
  const bg = color("--editor-surface", light ? "#fdfdfe" : "#1d1c1a");
  const fg = color("--foreground", light ? "#252939" : "#ece8e1");
  const data = buildMonacoThemeData(variant, {
    bg,
    fg,
    hint: color("--workspace-hint", fg),
    card: color("--card", bg),
    border: color("--border", bg),
    accent: color("--accent", bg),
    hover: color("--workspace-hover", bg),
    outline: color("--workspace-outline", bg),
    added: color("--hue-green", fg),
    removed: color("--hue-red", fg),
  }, light ? "light" : "dark", codeTheme);
  const style = root.style;
  style.setProperty("--editor-diff-added", data.colors["diffEditor.insertedLineBackground"]);
  style.setProperty("--editor-diff-removed", data.colors["diffEditor.removedLineBackground"]);
  monaco.editor.defineTheme(name, data);
  monaco.editor.setTheme(name);
  activeTheme = variant;
}
theme();
if (typeof document !== "undefined" && "fonts" in document && document.fonts) {
  void document.fonts.ready.then(() => monaco.editor.remeasureFonts());
  document.fonts.addEventListener?.("loadingdone", () => monaco.editor.remeasureFonts());
}
monaco.editor.onDidCreateDiffEditor((diff) => {
  for (const pane of [diff.getOriginalEditor(), diff.getModifiedEditor()]) {
    const tokenize = () => {
      const last = pane.getVisibleRanges().at(-1)?.endLineNumber;
      if (last && last <= 1000) pane.handleInitialized?.();
    };
    pane.onDidChangeModel(tokenize);
    pane.onDidChangeHiddenAreas(tokenize);
    pane.onDidLayoutChange(tokenize);
  }
  const services = StandaloneServices.initialize({});
  setHoverDelegateFactory((placement, instantHover) =>
    services.createInstance(WorkbenchHoverDelegate, placement, { instantHover }, {}),
  );
});
new MutationObserver(theme).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["class", "data-theme"],
});
export function observeLayout(
  node: HTMLElement,
  editor: { layout: (size: { width: number; height: number }) => void },
) {
  let lastWidth = 0;
  let lastHeight = 0;
  const layout = (width: number, height: number) => {
    if (!width || !height || (lastWidth === width && lastHeight === height)) return;
    lastWidth = width;
    lastHeight = height;
    editor.layout({ width, height });
  };
  const observer = new ResizeObserver(([entry]) => {
    layout(Math.round(entry.contentRect.width), Math.round(entry.contentRect.height));
  });
  observer.observe(node);
  layout(node.clientWidth, node.clientHeight);
  return () => observer.disconnect();
}
export const scrollbarSize = 11;
const editorScrollbarSize = 20;
export const chrome: monaco.editor.IEditorOptions &
  Pick<monaco.editor.IGlobalEditorOptions, "semanticHighlighting.enabled"> = {
  lineNumbersMinChars: 4,
  lineDecorationsWidth: 10,
  renderLineHighlight: "line",
  renderLineHighlightOnlyWhenFocus: false,
  overviewRulerBorder: false,
  hideCursorInOverviewRuler: true,
  smoothScrolling: true,
  cursorBlinking: "blink",
  cursorSmoothCaretAnimation: "off",
  "semanticHighlighting.enabled": true,
  bracketPairColorization: { enabled: true },
  fontLigatures: false,
  roundedSelection: true,
  guides: { indentation: true, highlightActiveIndentation: true },
  stickyScroll: { enabled: false },
  scrollbar: {
    vertical: "visible",
    horizontal: "visible",
    verticalScrollbarSize: editorScrollbarSize,
    horizontalScrollbarSize: editorScrollbarSize,
    useShadows: false,
  },
};
export { monaco };
