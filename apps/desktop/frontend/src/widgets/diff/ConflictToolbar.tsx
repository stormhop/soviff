import { ArrowDown, ArrowUp, Check } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import type { monaco } from "../editor/monaco";
import { acceptConflict, conflictBlocks, type ConflictBlock } from "./conflict-blocks";

export function ConflictToolbar({ editor, model, disabled, resolve }: {
  editor: monaco.editor.IStandaloneCodeEditor | null;
  model: monaco.editor.ITextModel;
  disabled: boolean;
  resolve: () => void;
}) {
  const version = model.getVersionId();
  const { blocks, incomplete } = useMemo(() => conflictBlocks(model.getValue()), [model, version]);
  const [selected, select] = useState(0);
  const index = Math.min(selected, blocks.length - 1);
  const block = blocks[index];
  function reveal(target: ConflictBlock) {
    if (!editor || editor.getModel() !== model) return;
    const position = model.getPositionAt(target.start);
    editor.setPosition(position);
    editor.revealLineInCenter(position.lineNumber);
  }
  useEffect(() => {
    if (!editor || editor.getModel() !== model || !block || incomplete) return;
    const start = model.getPositionAt(block.start);
    const end = model.getPositionAt(block.end - 1);
    const active = editor.createDecorationsCollection([{
      range: { startLineNumber: start.lineNumber, startColumn: 1, endLineNumber: end.lineNumber, endColumn: end.column },
      options: { isWholeLine: true, className: "active-conflict" },
    }]);
    const cursor = editor.onDidChangeCursorPosition(({ position }) => {
      if (model.getVersionId() !== version) return;
      const offset = model.getOffsetAt(position);
      const next = blocks.findIndex((item) => item.start <= offset && offset < item.end);
      if (next !== -1) select(next);
    });
    return () => {
      cursor.dispose();
      active.clear();
    };
  }, [editor, model, version, block, blocks, incomplete]);
  function navigate(step: number) {
    const next = (index + step + blocks.length) % blocks.length;
    select(next);
    reveal(blocks[next]);
  }
  function accept(choice: "current" | "incoming" | "both") {
    if (!block || !editor || editor.getModel() !== model || model.getVersionId() !== version) return;
    const start = model.getPositionAt(block.start);
    const end = model.getPositionAt(block.end);
    editor.pushUndoStop();
    editor.executeEdits("resolve-conflict", [{
      range: { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column },
      text: acceptConflict(model.getValue(), block, choice),
    }]);
    editor.pushUndoStop();
    const next = conflictBlocks(model.getValue()).blocks;
    if (next.length) {
      select(index % next.length);
      reveal(next[index % next.length]);
    }
  }
  return (
    <div className="editor-toolbar" role="group" aria-label={msg("Resolve conflicts")}>
      {incomplete ? (
        <span className="text-muted-foreground">{msg("Remove the remaining conflict markers before marking this file as resolved")}</span>
      ) : block ? (
        <>
          <Button size="xs" variant="ghost" onClick={() => reveal(block)}>
            {msg("Conflict {{index}} of {{total}}", { index: index + 1, total: blocks.length })}
          </Button>
          {blocks.length > 1 && <>
            <Button size="icon-xs" variant="ghost" onClick={() => navigate(-1)} aria-label={msg("Previous conflict")}><ArrowUp /></Button>
            <Button size="icon-xs" variant="ghost" onClick={() => navigate(1)} aria-label={msg("Next conflict")}><ArrowDown /></Button>
          </>}
          <Button size="xs" variant="outline" disabled={disabled || !editor} onClick={() => accept("current")}>{msg("Accept current")}</Button>
          <Button size="xs" variant="outline" disabled={disabled || !editor} onClick={() => accept("incoming")}>{msg("Accept incoming")}</Button>
          <Button size="xs" variant="outline" disabled={disabled || !editor} onClick={() => accept("both")}>{msg("Accept both")}</Button>
        </>
      ) : <span className="text-muted-foreground">{msg("No conflict markers left")}</span>}
      <Button size="xs" variant="outline" className="ml-auto" disabled={disabled || incomplete || !!block} onClick={resolve}>
        <Check />{msg("Mark as resolved")}
      </Button>
    </div>
  );
}
