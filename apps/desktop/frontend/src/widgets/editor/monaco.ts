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
if (nativeWindow) {
  BrowserClipboardService.prototype.installWebKitWriteTextWorkaround = installNativeClipboard;
}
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
  });
  defaults.setCompilerOptions({
    ...defaults.getCompilerOptions(),
    jsx: monaco.typescript.JsxEmit.Preserve,
  });
}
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

const darkRules: monaco.editor.ITokenThemeRule[] = [
  { token: "", foreground: "cdd6f4" },
  { token: "comment", foreground: "6c7086", fontStyle: "italic" },
  { token: "keyword", foreground: "cba6f7" },
  { token: "keyword.control", foreground: "cba6f7" },
  { token: "keyword.flow", foreground: "cba6f7" },
  { token: "storage", foreground: "cba6f7" },
  { token: "storage.type", foreground: "cba6f7" },
  { token: "metatag", foreground: "f38ba8" },
  { token: "shebang", foreground: "f38ba8" },
  { token: "string", foreground: "a6e3a1" },
  { token: "string.escape", foreground: "f5c2e7" },
  { token: "string.key.json", foreground: "89b4fa" },
  { token: "string.value.json", foreground: "a6e3a1" },
  { token: "regexp", foreground: "f5c2e7" },
  { token: "number", foreground: "fab387" },
  { token: "number.hex", foreground: "fab387" },
  { token: "number.float", foreground: "fab387" },
  { token: "constant", foreground: "fab387" },
  { token: "constant.language", foreground: "fab387" },
  { token: "delimiter", foreground: "9399b2" },
  { token: "delimiter.bracket", foreground: "9399b2" },
  { token: "delimiter.parenthesis", foreground: "9399b2" },
  { token: "delimiter.square", foreground: "9399b2" },
  { token: "delimiter.curly", foreground: "9399b2" },
  { token: "operator", foreground: "89dceb" },
  { token: "type", foreground: "f9e2af" },
  { token: "type.identifier", foreground: "f9e2af" },
  { token: "class", foreground: "f9e2af" },
  { token: "interface", foreground: "f9e2af" },
  { token: "struct", foreground: "f9e2af" },
  { token: "enum", foreground: "f9e2af" },
  { token: "function", foreground: "89b4fa" },
  { token: "predefined", foreground: "89b4fa" },
  { token: "variable", foreground: "cdd6f4" },
  { token: "variable.predefined", foreground: "f38ba8" },
  { token: "variable.parameter", foreground: "eba0ac" },
  { token: "identifier", foreground: "cdd6f4" },
  { token: "attribute.name", foreground: "89b4fa" },
  { token: "attribute.value", foreground: "a6e3a1" },
  { token: "tag", foreground: "cba6f7" },
  { token: "key", foreground: "89b4fa" },
];

const lightRules: monaco.editor.ITokenThemeRule[] = [
  { token: "", foreground: "1e2030" },
  { token: "comment", foreground: "6c6f85", fontStyle: "italic" },
  { token: "keyword", foreground: "8839ef" },
  { token: "keyword.control", foreground: "8839ef" },
  { token: "keyword.flow", foreground: "8839ef" },
  { token: "storage", foreground: "8839ef" },
  { token: "storage.type", foreground: "8839ef" },
  { token: "metatag", foreground: "d20f39" },
  { token: "shebang", foreground: "d20f39" },
  { token: "string", foreground: "40a02b" },
  { token: "string.escape", foreground: "ea76cb" },
  { token: "string.key.json", foreground: "1e66f5" },
  { token: "string.value.json", foreground: "40a02b" },
  { token: "regexp", foreground: "ea76cb" },
  { token: "number", foreground: "fe640b" },
  { token: "number.hex", foreground: "fe640b" },
  { token: "number.float", foreground: "fe640b" },
  { token: "constant", foreground: "fe640b" },
  { token: "constant.language", foreground: "fe640b" },
  { token: "delimiter", foreground: "6c6f85" },
  { token: "delimiter.bracket", foreground: "6c6f85" },
  { token: "delimiter.parenthesis", foreground: "6c6f85" },
  { token: "delimiter.square", foreground: "6c6f85" },
  { token: "delimiter.curly", foreground: "6c6f85" },
  { token: "operator", foreground: "04a5e5" },
  { token: "type", foreground: "df8e1d" },
  { token: "type.identifier", foreground: "df8e1d" },
  { token: "class", foreground: "df8e1d" },
  { token: "interface", foreground: "df8e1d" },
  { token: "struct", foreground: "df8e1d" },
  { token: "enum", foreground: "df8e1d" },
  { token: "function", foreground: "1e66f5" },
  { token: "predefined", foreground: "1e66f5" },
  { token: "variable", foreground: "1e2030" },
  { token: "variable.predefined", foreground: "d20f39" },
  { token: "variable.parameter", foreground: "e64553" },
  { token: "identifier", foreground: "1e2030" },
  { token: "attribute.name", foreground: "1e66f5" },
  { token: "attribute.value", foreground: "40a02b" },
  { token: "tag", foreground: "8839ef" },
  { token: "key", foreground: "1e66f5" },
];

function theme() {
  const dark = document.documentElement.classList.contains("dark");
  const variant = document.documentElement.dataset.theme;
  const mocha = dark && variant === "catppuccin-mocha";
  const name = !dark ? "soviff-light" : mocha ? "soviff-catppuccin-mocha" : "soviff-dark";
  const styles = getComputedStyle(document.documentElement);
  const bg = toHexColor(
    styles.getPropertyValue("--editor-surface") || styles.getPropertyValue("--background"),
    !dark ? "#ffffff" : mocha ? "#1e1e2d" : "#0a0a0a",
  );
  const fg = toHexColor(
    styles.getPropertyValue("--foreground"),
    !dark ? "#0a0a0a" : mocha ? "#cdd6f4" : "#f0f0f0",
  );
  const card = toHexColor(
    styles.getPropertyValue("--card"),
    !dark ? "#ffffff" : mocha ? "#272737" : "#171717",
  );
  const border = toHexColor(
    styles.getPropertyValue("--border"),
    !dark ? "#e4e4e7" : mocha ? "#45475a" : "#323232",
  );
  const accent = toHexColor(
    styles.getPropertyValue("--accent"),
    !dark ? "#f1f5f9" : mocha ? "#313244" : "#262626",
  );
  const menuColors = {
    "menu.background": card,
    "menu.foreground": fg,
    "menu.selectionBackground": accent,
    "menu.selectionForeground": fg,
    "menu.border": border,
    "menu.separatorBackground": border,
  };
  monaco.editor.defineTheme(name, {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules: dark ? darkRules : lightRules,
    colors: {
      ...menuColors,
      ...(mocha
      ? {
          "editor.background": bg,
          "editorGutter.background": bg,
          "editor.foreground": fg,
          "editor.lineHighlightBackground": "#31324466",
          "editor.lineHighlightBorder": "#00000000",
          "editor.selectionBackground": "#585b7066",
          "editor.inactiveSelectionBackground": "#585b7040",
          "editorLineNumber.foreground": "#6c7086",
          "editorLineNumber.activeForeground": "#b4befe",
          "editorCursor.foreground": "#f5e0dc",
          "editorIndentGuide.background1": "#313244",
          "editorIndentGuide.activeBackground1": "#585b70",
          "editorBracketMatch.background": "#585b7055",
          "editorBracketMatch.border": "#89b4fa",
          "editorBracketHighlight.foreground1": "#f9e2af",
          "editorBracketHighlight.foreground2": "#b4befe",
          "editorBracketHighlight.foreground3": "#94e2d5",
          "editorWidget.background": card,
          "editorWidget.border": "#45475a",
          "diffEditor.insertedLineBackground": "#a6e3a11f",
          "diffEditor.insertedTextBackground": "#a6e3a133",
          "diffEditor.removedLineBackground": "#f38ba824",
          "diffEditor.removedTextBackground": "#f38ba838",
          "diffEditorGutter.insertedLineBackground": "#a6e3a126",
          "diffEditorGutter.removedLineBackground": "#f38ba82e",
          "diffEditorOverview.insertedForeground": "#a6e3a1aa",
          "diffEditorOverview.removedForeground": "#f38ba8aa",
          "scrollbarSlider.background": "#585b7055",
          "scrollbarSlider.hoverBackground": "#6c708688",
          "scrollbarSlider.activeBackground": "#7f849caa",
        }
      : dark
        ? {
            "editor.background": bg,
            "editorGutter.background": bg,
            "editor.foreground": fg,
            "editor.lineHighlightBackground": "#26262666",
            "editor.lineHighlightBorder": "#00000000",
            "editor.selectionBackground": "#40404088",
            "editor.inactiveSelectionBackground": "#40404044",
            "editorLineNumber.foreground": "#737373",
            "editorLineNumber.activeForeground": "#e5e5e5",
            "editorCursor.foreground": "#f0f0f0",
            "editorIndentGuide.background1": "#262626",
            "editorIndentGuide.activeBackground1": "#404040",
            "editorBracketMatch.background": "#40404066",
            "editorBracketMatch.border": "#a3a3a3",
            "editorBracketHighlight.foreground1": "#f9e2af",
            "editorBracketHighlight.foreground2": "#b4befe",
            "editorBracketHighlight.foreground3": "#94e2d5",
            "editorWidget.background": card,
            "editorWidget.border": "#323232",
            "diffEditor.insertedLineBackground": "#22c55e1c",
            "diffEditor.insertedTextBackground": "#22c55e30",
            "diffEditor.removedLineBackground": "#ef444420",
            "diffEditor.removedTextBackground": "#ef444434",
            "diffEditorGutter.insertedLineBackground": "#22c55e24",
            "diffEditorGutter.removedLineBackground": "#ef44442a",
            "diffEditorOverview.insertedForeground": "#22c55eaa",
            "diffEditorOverview.removedForeground": "#ef4444aa",
            "scrollbarSlider.background": "#52525255",
            "scrollbarSlider.hoverBackground": "#73737388",
            "scrollbarSlider.activeBackground": "#a3a3a3aa",
          }
        : {
            "editor.background": bg,
            "editorGutter.background": bg,
            "editor.foreground": fg,
            "editor.lineHighlightBackground": "#0000000a",
            "editor.lineHighlightBorder": "#00000000",
            "editorLineNumber.foreground": "#8c8fa1",
            "editorLineNumber.activeForeground": "#4c4f69",
            "editorIndentGuide.background1": "#e6e9ef",
            "editorIndentGuide.activeBackground1": "#ccd0da",
            "editorWidget.background": card,
            "diffEditor.insertedLineBackground": "#40a02b1a",
            "diffEditor.insertedTextBackground": "#40a02b2e",
            "diffEditor.removedLineBackground": "#d20f391a",
            "diffEditor.removedTextBackground": "#d20f392e",
            "diffEditorGutter.insertedLineBackground": "#40a02b1f",
            "diffEditorGutter.removedLineBackground": "#d20f391f",
            "diffEditorOverview.insertedForeground": "#40a02b99",
            "diffEditorOverview.removedForeground": "#d20f3999",
            "scrollbarSlider.background": "#8c8fa12e",
            "scrollbarSlider.hoverBackground": "#8c8fa155",
            "scrollbarSlider.activeBackground": "#8c8fa177",
          }),
    },
  });
  monaco.editor.setTheme(name);
}
theme();
monaco.editor.onDidCreateDiffEditor(() => {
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
