import { editorCache } from "./editor-cache";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { msg } from "../../shared/i18n/use-translate";
import { chrome, monaco, observeLayout } from "./monaco";
import { editorTypography } from "./typography";
import { attachDiffCommentGutter, trackDiffCommentGutters, type DiffCommentGutter } from "./diff-comment-gutter";
import { detectMonacoLanguage, setModelFilePath } from "./monaco-syntax";
import { disposeAfterScroll, fitDiffViewport } from "./diff-viewport";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
export type Anchor = { side: string; start: number; end: number; text: string };

function syncLineNumbers(editor: monaco.editor.IStandaloneDiffEditor, split: boolean) {
  const original = editor.getOriginalEditor();
  const modified = editor.getModifiedEditor();
  const wanted = split ? "on" : "off";
  if (original.getRawOptions().lineNumbers !== wanted) original.updateOptions({ lineNumbers: wanted });
  if (modified.getRawOptions().lineNumbers !== "on") modified.updateOptions({ lineNumbers: "on" });
}

const editors = editorCache<monaco.editor.IStandaloneDiffEditor>();

export function DiffSurface({
  original,
  modified,
  path,
  split,
  onNote,
  whitespace: whitespaceOverride,
  hunks,
  notes,
  fit = false,
  onEditor,
  onPaint,
  editable = false,
  modifiedModel,
  collapseUnchanged,
  revealLine,
}: {
  onPaint?: () => void;
  onEditor?: (editor: monaco.editor.IStandaloneDiffEditor | null) => void;
  editable?: boolean;
  modifiedModel?: monaco.editor.ITextModel;
  collapseUnchanged?: boolean;
  revealLine?: number;
  fit?: boolean;
  original: string;
  modified: string;
  path: string;
  split: boolean;
  whitespace?: boolean;
  notes?: {
    id: string;
    side: string;
    start: number;
    end: number;
    outdated: boolean;
    body: string;
  }[];
  hunks?: { line: number; label: string; apply: () => void }[];
  onNote?: (a: Anchor) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    callback = useRef(onNote);
  const instance = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const sideBySide = useRef(split);
  const savedView = useRef<monaco.editor.IDiffEditorViewState | null>(null);
  callback.current = onNote;
  const editorCallback = useRef(onEditor);
  editorCallback.current = onEditor;
  const pinned = useRef(notes);
  pinned.current = notes;
  const settings = useSettingsStore((s) => s.settings);
  const whitespace = whitespaceOverride ?? settings.diffShowWhitespace;
  const collapse = collapseUnchanged ?? settings.collapseUnchanged;
  const appearance = useMemo<monaco.editor.IDiffEditorOptions>(() => ({
    ...editorTypography(settings, "diff"),
    renderSideBySide: split,
    renderWhitespace: whitespace ? "all" : "none",
    wordWrap: settings.wrapLines ? "on" : "off",
    wordWrapOverride2: "inherit",
    diffWordWrap: settings.wrapLines ? "on" : "off",
  }), [settings.codeFontSize, settings.editorFont, settings.terminalFont, settings.wrapLines, split, whitespace]);
  useLayoutEffect(() => {
    sideBySide.current = split;
    const ed = instance.current;
    if (!ed) return;
    ed.updateOptions(appearance);
    syncLineNumbers(ed, split);
  }, [appearance, split]);
  useEffect(() => {
    const node = host.current!;
    const cached = !fit ? editors.take(node) : undefined;
    const ed = cached ?? monaco.editor.createDiffEditor(node, {
      ...chrome,
      ...(fit
        ? {
            scrollbar: {
              vertical: "hidden",
              horizontal: "auto",
              alwaysConsumeMouseWheel: false,
              verticalScrollbarSize: 0,
              horizontalScrollbarSize: 10,
              ignoreHorizontalScrollbarInContentHeight: true,
              useShadows: false,
            },
            smoothScrolling: false,
            renderLineHighlightOnlyWhenFocus: true,
          }
        : {}),
      readOnly: !editable,
      originalEditable: false,
      useInlineViewWhenSpaceIsLimited: false,
      automaticLayout: false,
      minimap: { enabled: false },
      ...appearance,
      padding: { top: 6, bottom: fit ? 12 : 0 },
      scrollBeyondLastLine: false,
      find: {
        addExtraSpaceOnTop: false,
        autoFindInSelection: "never",
        seedSearchStringFromSelection: "selection",
      },
      hideUnchangedRegions: {
        enabled: collapse,
        minimumLineCount: 6,
        contextLineCount: 3,
      },
      glyphMargin: !!callback.current,
      lineNumbers: "on",
      lineNumbersMinChars: callback.current ? 3 : 5,
      renderOverviewRuler: !fit,
      ...(fit
        ? {}
        : {
            scrollbar: {
              verticalScrollbarSize: 20,
              horizontalScrollbarSize: 20,
              verticalSliderSize: 20,
              horizontalSliderSize: 20,
              useShadows: false,
            },
          }),
    });
    if (cached) {
      ed.updateOptions({
        ...appearance,
        readOnly: !editable,
        glyphMargin: !!callback.current,
        hideUnchangedRegions: { enabled: collapse, minimumLineCount: 6, contextLineCount: 3 },
      });
    }
    const lineNumberPolicy = () => syncLineNumbers(ed, sideBySide.current);
    lineNumberPolicy();
    const lineNumberSubscriptions = [
      ed.getOriginalEditor().onDidChangeConfiguration(lineNumberPolicy),
      ed.getModifiedEditor().onDidChangeConfiguration(lineNumberPolicy),
    ];
    const language = detectMonacoLanguage(path, monaco.languages.getLanguages());
    const left = monaco.editor.createModel(original, language),
      right = modifiedModel ?? monaco.editor.createModel(modified, language);
    setModelFilePath(left, path);
    setModelFilePath(right, path);
    const syncWholeFileClass = () => {
      const leftLen = left.getValueLength();
      const rightLen = right.getValueLength();
      node.classList.toggle("diff-whole-file-added", leftLen === 0 && rightLen > 0);
      node.classList.toggle("diff-whole-file-deleted", rightLen === 0 && leftLen > 0);
    };
    syncWholeFileClass();
    const wholeFileContent = right.onDidChangeContent(syncWholeFileClass);
    const previousView = savedView.current;
    instance.current = ed;
    const viewModel = ed.createViewModel({ original: left, modified: right });
    ed.setModel(viewModel);
    editorCallback.current?.(ed);
    ed.getModifiedEditor().updateOptions({ readOnly: !editable });
    let active = true;
    let didReveal = false;
    let userInteracted = false;
    let revealFrame = 0;
    const cancelReveal = () => {
      userInteracted = true;
      didReveal = true;
      cancelAnimationFrame(revealFrame);
    };
    for (const eventName of ["pointerdown", "wheel", "keydown"] as const) {
      node.addEventListener(eventName, cancelReveal, { capture: true, passive: true });
    }
    const reveal = () => {
      if (!active || didReveal || userInteracted) return;
      const changes = ed.getLineChanges();
      if (!changes?.length) return;
      const child = ed.getModifiedEditor();
      cancelAnimationFrame(revealFrame);
      revealFrame = requestAnimationFrame(() => {
        if (!active || userInteracted || !child.getModel()) return;
        if (previousView) ed.restoreViewState(previousView);
        else if (!fit) {
          const line = revealLine
            ? Math.max(1, Math.min(child.getModel()!.getLineCount(), revealLine))
            : Math.max(1, changes[0].modifiedStartLineNumber);
          child.setPosition({ lineNumber: line, column: 1 });
          child.revealLineInCenter(line, monaco.editor.ScrollType.Immediate);
        }
        didReveal = true;
      });
    };
    let paintFrame = 0;
    const painted = onPaint && ed.onDidUpdateDiff(() => {
      painted?.dispose();
      paintFrame = requestAnimationFrame(onPaint);
    });
    const diffUpdate = ed.onDidUpdateDiff(reveal);
    const actions: monaco.IDisposable[] = [];
    const gutters: Partial<Record<"original" | "modified", DiffCommentGutter>> = {};
    const noteBySide = new Map<"original" | "modified", () => void>();
    for (const [side, child] of [
      ["original", ed.getOriginalEditor()],
      ["modified", ed.getModifiedEditor()],
    ] as const) {
      const focusExistingThread = (row: number, shiftKey: boolean) => {
        const thread = pinned.current?.find(
          (n) => !n.outdated && n.side === side && row >= n.start && row <= n.end,
        );
        if (!thread || shiftKey) return false;
        const card = node.querySelector<HTMLElement>('[data-note-id="' + CSS.escape(thread.id) + '"]');
        if (!card) return false;
        card.focus({ preventScroll: true });
        return true;
      };
      const note = (range?: { start: number; end: number }) => {
        if (!active || !callback.current) return;
        const model = child.getModel();
        if (!model) return;
        let start: number;
        let end: number;
        if (range) {
          start = range.start;
          end = range.end;
        } else {
          const selection = child.getSelection();
          if (!selection) return;
          start = selection.startLineNumber;
          end = selection.endLineNumber;
        }
        const maxLine = model.getLineCount();
        const clampedStart = Math.max(1, Math.min(maxLine, Math.min(start, end)));
        const clampedEnd = Math.max(1, Math.min(maxLine, Math.max(start, end)));
        callback.current({
          side,
          start: clampedStart,
          end: clampedEnd,
          text: model.getValueInRange(
            new monaco.Range(clampedStart, 1, clampedEnd, model.getLineMaxColumn(clampedEnd)),
          ),
        });
      };
      noteBySide.set(side, () => note());
      const bind = (id: string, label: string, key: number, run: () => void) =>
        actions.push(child.addAction({ id, label, keybindings: [key], run }));
      bind("next", "Next change", monaco.KeyCode.F7, () => ed.goToDiff("next"));
      bind(
        "previous",
        "Previous change",
        monaco.KeyMod.Shift | monaco.KeyCode.F7,
        () => ed.goToDiff("previous"),
      );
      bind("find", "Find", monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyF, () => {
        void child.getAction("actions.find")?.run();
      });
      if (callback.current) {
        if (!editable || side === "original")
          bind("comment", "Add review note", monaco.KeyCode.KeyC, () => note());
        bind(
          "review",
          "Add review note",
          monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyA,
          () => note(),
        );
        const gutter = attachDiffCommentGutter({
          editor: child,
          label: msg("Add review note"),
          onCommit: (range) => note(range),
          onExistingPinClick: focusExistingThread,
        });
        gutters[side] = gutter;
        actions.push(gutter);
        actions.push(
          child.onMouseDown((e) => {
            if (
              e.target.type ===
                monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
              e.target.position
            ) {
              const row = e.target.position.lineNumber;
              if (focusExistingThread(row, e.event.shiftKey)) return;
              const prior = child.getPosition();
              if (e.event.shiftKey && prior) {
                child.setSelection(
                  monaco.Selection.fromPositions(prior, e.target.position),
                );
              } else child.setPosition(e.target.position);
              note();
            }
          }),
        );
      }
    }
    if (gutters.original && gutters.modified) {
      const { original, modified } = gutters;
      actions.push(trackDiffCommentGutters(node, { original, modified }, () => sideBySide.current));
    }
    const reviewShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !node.contains(target) || target.closest(".review-note")) return;
      const modified = ed.getModifiedEditor();
      const original = ed.getOriginalEditor();
      const side = target.closest(".modified-in-monaco-diff-editor") || modified.hasTextFocus()
        ? "modified"
        : target.closest(".original-in-monaco-diff-editor") || original.hasTextFocus()
          ? "original"
          : null;
      if (!side) return;
      if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopImmediatePropagation();
        void (side === "modified" ? modified : original).getAction("actions.find")?.run();
        return;
      }
      if (!event.shiftKey || event.key.toLowerCase() !== "a") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      noteBySide.get(side)?.();
    };
    window.addEventListener("keydown", reviewShortcut, true);
    actions.push({ dispose: () => window.removeEventListener("keydown", reviewShortcut, true) });
    const section = fit ? node.closest("article") : null;
    const scroll = section?.closest<HTMLElement>(".diff-scroll");
    const stop = scroll ? fitDiffViewport(node, scroll, ed, () => sideBySide.current, collapse) : observeLayout(node, ed);
    return () => {
      lineNumberSubscriptions.forEach((d) => d.dispose());
      wholeFileContent.dispose();
      node.classList.remove("diff-whole-file-added", "diff-whole-file-deleted");
      for (const eventName of ["pointerdown", "wheel", "keydown"] as const) {
        node.removeEventListener(eventName, cancelReveal, true);
      }
      diffUpdate.dispose();
      painted?.dispose();
      cancelAnimationFrame(paintFrame);
      cancelAnimationFrame(revealFrame);
      stop();
      active = false;
      savedView.current = ed.saveViewState() ?? savedView.current;
      actions.forEach((a) => a.dispose());
      instance.current = null;
      editorCallback.current?.(null);
      ed.setModel(null);
      if (scroll?.isConnected && !section?.isConnected) disposeAfterScroll(scroll, ed);
      else if (fit) ed.dispose();
      else editors.release(node, ed);
      viewModel.dispose();
      left.dispose();
      if (!modifiedModel) right.dispose();
    };
  }, [
    original,
    path,
    collapse,
    fit,
    editable,
    modifiedModel,
    revealLine,
    modifiedModel ? undefined : modified,
  ]);
  useEffect(() => {
    const child = instance.current?.getModifiedEditor();
    if (!child || !hunks?.length) return;
    const layer = document.createElement("div");
    layer.className = "hunk-actions";
    host.current!.append(layer);
    const buttons = new Map<number, HTMLButtonElement>();
    const position = () => {
      const model = child.getModel();
      if (!model) return;
      const height = layer.clientHeight;
      const scrollTop = child.getScrollTop();
      const lastLine = model.getLineCount();
      const topAt = (index: number) => {
        const line = Math.max(1, Math.min(lastLine, hunks[index].line));
        return child.getTopForLineNumber(line) - scrollTop;
      };
      let first = 0, end = hunks.length;
      while (first < end) {
        const mid = Math.floor((first + end) / 2);
        if (topAt(mid) < 0) first = mid + 1;
        else end = mid;
      }
      const offsets: number[] = [];
      for (let i = first; i < hunks.length; i++) {
        const top = topAt(i);
        if (top >= height) break;
        offsets.push(top);
      }
      for (const [i, button] of buttons) {
        if (i >= first && i < first + offsets.length) continue;
        button.remove();
        buttons.delete(i);
      }
      let next = layer.firstElementChild;
      for (const [offset, top] of offsets.entries()) {
        const i = first + offset;
        let button = buttons.get(i);
        if (!button) {
          button = document.createElement("button");
          button.className = "hunk-control";
          button.textContent = hunks[i].label;
          button.onclick = hunks[i].apply;
          layer.insertBefore(button, next);
          buttons.set(i, button);
        }
        next = button.nextElementSibling;
        button.style.top = top + "px";
      }
    };
    const watchers = [
      child.onDidScrollChange(position),
      child.onDidLayoutChange(position),
      child.onDidContentSizeChange(position),
    ];
    position();
    return () => {
      watchers.forEach((w) => w.dispose());
      layer.remove();
    };
  }, [hunks, split, original, path, collapse, fit, editable, modifiedModel, revealLine,
    modifiedModel ? undefined : modified, appearance]);
  useEffect(() => {
    const ed = instance.current;
    if (!ed || !notes?.length) return;
    const pins = (["original", "modified"] as const).map((side) => {
      const child =
        side === "original" ? ed.getOriginalEditor() : ed.getModifiedEditor();
      return child.createDecorationsCollection(
        notes
          .filter((n) => !n.outdated && n.side === side)
          .map((n) => ({
            range: new monaco.Range(n.start, 1, n.end, 1),
            options: {
              glyphMarginClassName: "review-note-pin",
              glyphMarginHoverMessage: { value: n.body },
            },
          })),
      );
    });
    return () => pins.forEach((p) => p.clear());
  }, [notes, original, modified, split, whitespace, settings]);
  return <div ref={host} className="editor-surface" />;
}
