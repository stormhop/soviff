import { useEffect, useRef } from "react";
import { chrome, editorFont, monaco, observeLayout } from "./monaco";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
export type Anchor = { side: string; start: number; end: number; text: string };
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
  editable = false,
  modifiedModel,
  collapseUnchanged,
  revealLine,
}: {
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
  const savedView = useRef<monaco.editor.IDiffEditorViewState | null>(null);
  callback.current = onNote;
  const editorCallback = useRef(onEditor);
  editorCallback.current = onEditor;
  const pinned = useRef(notes);
  pinned.current = notes;
  const settings = useSettingsStore((s) => s.settings);
  const whitespace = whitespaceOverride ?? settings.diffShowWhitespace;
  const collapse = collapseUnchanged ?? settings.collapseUnchanged;
  useEffect(() => {
    const node = host.current!;
    const ed = monaco.editor.createDiffEditor(node, {
      ...chrome,
      ...(fit
        ? {
            scrollbar: { vertical: "hidden", horizontal: "auto", alwaysConsumeMouseWheel: false, verticalScrollbarSize: 0, horizontalScrollbarSize: 10, useShadows: false },
            renderOverviewRuler: false,
          }
        : {}),
      readOnly: !editable,
      originalEditable: false,
      renderSideBySide: split,
      useInlineViewWhenSpaceIsLimited: false,
      automaticLayout: false,
      minimap: { enabled: false },
      fontSize: settings.codeFontSize,
      fontFamily: editorFont(settings.editorFont, settings.terminalFont),
      scrollBeyondLastLine: false,
      renderWhitespace: whitespace ? "all" : "none",
      wordWrap: settings.wrapLines ? "on" : "off",
      diffWordWrap: settings.wrapLines ? "on" : "off",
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
    const lineNumberPolicy = () => {
      const original = ed.getOriginalEditor(),
        modified = ed.getModifiedEditor(),
        wanted = split ? "on" : "off";
      if (original.getRawOptions().lineNumbers !== wanted) original.updateOptions({ lineNumbers: wanted });
      if (modified.getRawOptions().lineNumbers !== "on") modified.updateOptions({ lineNumbers: "on" });
    };
    lineNumberPolicy();
    const lineNumberSubscriptions = [
      ed.getOriginalEditor().onDidChangeConfiguration(lineNumberPolicy),
      ed.getModifiedEditor().onDidChangeConfiguration(lineNumberPolicy),
    ];
    const language = monaco.languages
      .getLanguages()
      .find((l) => l.extensions?.includes("." + path.split(".").pop()))?.id;
    const left = monaco.editor.createModel(original, language),
      right = modifiedModel ?? monaco.editor.createModel(modified, language);
    const previousView = savedView.current;
    instance.current = ed;
    editorCallback.current?.(ed);
    ed.setModel({ original: left, modified: right });
    ed.getModifiedEditor().updateOptions({ readOnly: !editable });
    let active = true;
    let didReveal = false;
    let revealFrame = 0;
    const reveal = () => {
      if (!active || didReveal) return;
      const changes = ed.getLineChanges();
      if (!changes?.length) return;
      const child = ed.getModifiedEditor();
      cancelAnimationFrame(revealFrame);
      revealFrame = requestAnimationFrame(() => {
        if (!active || !child.getModel()) return;
        if (previousView) ed.restoreViewState(previousView);
        else {
          const line = revealLine
            ? Math.max(1, Math.min(child.getModel()!.getLineCount(), revealLine))
            : Math.max(1, changes[0].modifiedStartLineNumber);
          child.setPosition({ lineNumber: line, column: 1 });
          child.revealLineInCenter(line);
        }
        didReveal = true;
      });
    };
    const diffUpdate = ed.onDidUpdateDiff(reveal);
    const actions: monaco.IDisposable[] = [];
    const noteBySide = new Map<"original" | "modified", () => void>();
    for (const [side, child] of [
      ["original", ed.getOriginalEditor()],
      ["modified", ed.getModifiedEditor()],
    ] as const) {
      const note = async () => {
        const selection = child.getSelection();
        if (!selection || !callback.current) return;
        const start = selection.startLineNumber,
          end = selection.endLineNumber;
        if (!ed.getLineChanges()?.length) {
          await new Promise<void>((resolve) => {
            let subscription: monaco.IDisposable | undefined;
            const finish = () => {
              subscription?.dispose();
              resolve();
            };
            subscription = ed.onDidUpdateDiff(finish);
            if (ed.getLineChanges()) finish();
          });
        }
        if (!active) return;
        if (
          !ed
            .getLineChanges()
            ?.some((h) =>
              side === "modified"
                ? start >= h.modifiedStartLineNumber &&
                  end <= h.modifiedEndLineNumber
                : start >= h.originalStartLineNumber &&
                  end <= h.originalEndLineNumber,
            )
        )
          return;
        const model = child.getModel()!;
        callback.current({
          side,
          start,
          end,
          text: model.getValueInRange(
            new monaco.Range(start, 1, end, model.getLineMaxColumn(end)),
          ),
        });
      };
      noteBySide.set(side, note);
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
          bind("comment", "Add review note", monaco.KeyCode.KeyC, note);
        bind(
          "review",
          "Add review note",
          monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyA,
          note,
        );
        const decorations = child.createDecorationsCollection();
        child.onMouseMove((e) => {
          const line = e.target.position?.lineNumber;
          if (line)
            decorations.set([
              {
                range: new monaco.Range(line, 1, line, 1),
                options: { glyphMarginClassName: "diff-add-note" },
              },
            ]);
        });
        child.onMouseDown((e) => {
          if (
            e.target.type ===
              monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
            e.target.position
          ) {
            const row = e.target.position.lineNumber;
            const thread = pinned.current?.find(
              (n) =>
                !n.outdated &&
                n.side === side &&
                row >= n.start &&
                row <= n.end,
            );
            if (thread && !e.event.shiftKey) {
              node
                .closest("article")
                ?.querySelector<HTMLElement>(
                  '[data-note-id="' + CSS.escape(thread.id) + '"]',
                )
                ?.focus();
              return;
            }
            const prior = child.getPosition();
            if (e.event.shiftKey && prior) {
              child.setSelection(
                monaco.Selection.fromPositions(prior, e.target.position),
              );
            } else child.setPosition(e.target.position);
            note();
          }
        });
      }
    }
    const reviewShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !node.contains(target)) return;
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
    const fitHeight = () => {
      if (!fit || !active) return;
      const height = Math.max(ed.getOriginalEditor().getContentHeight(), ed.getModifiedEditor().getContentHeight()) + 12;
      const next = Math.max(60, height) + "px";
      if (node.style.height !== next) node.style.height = next;
    };
    const sizing = fit
      ? [ed.getOriginalEditor().onDidContentSizeChange(fitHeight), ed.getModifiedEditor().onDidContentSizeChange(fitHeight), ed.onDidUpdateDiff(fitHeight)]
      : [];
    fitHeight();
    const stop = observeLayout(node, ed);
    return () => {
      sizing.forEach((d) => d.dispose());
      lineNumberSubscriptions.forEach((d) => d.dispose());
      diffUpdate.dispose();
      cancelAnimationFrame(revealFrame);
      stop();
      active = false;
      savedView.current = ed.saveViewState() ?? savedView.current;
      actions.forEach((a) => a.dispose());
      instance.current = null;
      editorCallback.current?.(null);
      const dispose = () => {
        ed.setModel(null);
        ed.dispose();
        window.setTimeout(() => {
          left.dispose();
          if (!modifiedModel) right.dispose();
        }, 0);
      };
      window.setTimeout(dispose, 210);
    };
  }, [
    original,
    path,
    split,
    whitespace,
    settings.wrapLines,
    collapse,
    settings.codeFontSize,
    settings.editorFont,
    settings.terminalFont,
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
    const buttons = hunks.map((h) => {
      const btn = document.createElement("button");
      btn.className = "hunk-control";
      btn.textContent = h.label;
      btn.onclick = h.apply;
      layer.append(btn);
      return btn;
    });
    const position = () => {
      for (const [i, h] of hunks.entries()) {
        const line = Math.max(
          1,
          Math.min(child.getModel()!.getLineCount(), h.line),
        );
        const top = child.getTopForLineNumber(line) - child.getScrollTop();
        buttons[i].style.top = top + "px";
        buttons[i].hidden = top < 0 || top >= layer.clientHeight;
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
  }, [hunks, split, original, modified, whitespace, settings]);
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
