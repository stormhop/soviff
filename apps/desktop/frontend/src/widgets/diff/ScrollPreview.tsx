import { useEffect, useReducer } from "react";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type { DiskFile } from "../editor/document";
import { editorFont } from "../editor/monaco";
import { preparePreview, readPreview } from "./preview-queue";

function lines(text: string, start: number, count: number, kind?: "add" | "remove") {
  if (!count) return null;
  const numbers = Array.from({ length: count }, (_, i) => start + i).join("\n");
  return (
    <div className="diff-preview-lines" data-change={kind}>
      <span>{numbers}</span>
      <span>{text + "\n"}</span>
    </div>
  );
}

export function ScrollPreview({
  content,
  split,
  visible,
  prepare,
  fitted,
}: {
  content: { original: DiskFile; modified: DiskFile };
  split: boolean;
  visible: boolean;
  prepare: boolean;
  fitted: boolean;
}) {
  const {
    codeFontSize: size,
    editorFont: font,
    terminalFont,
    collapseUnchanged,
    wrapLines,
  } = useSettingsStore((s) => s.settings);
  const [, refresh] = useReducer((n) => n + 1, 0);
  const blocks = readPreview(content, collapseUnchanged);
  useEffect(() => {
    if (blocks || !prepare) return;
    const controller = new AbortController();
    const { signal } = controller;
    void preparePreview(content, collapseUnchanged, visible, signal)
      .then((result) => {
        if (!signal.aborted && result) refresh();
      })
      .catch((error) => {
        if (!signal.aborted) console.error(error);
      });
    return () => controller.abort();
  }, [blocks, content, collapseUnchanged, visible, prepare]);

  if (!blocks) return <div aria-busy="true" className="diff-section-body diff-placeholder" />;
  return (
    <div
      className="diff-scroll-preview"
      data-split={split || undefined}
      data-wrap={wrapLines || undefined}
      aria-hidden
      style={{
        minHeight: fitted ? "var(--diff-body-height)" : undefined,
        fontSize: size,
        lineHeight: Math.round(size * 1.5) + "px",
        fontFamily: editorFont(font, terminalFont),
      }}
    >
      {blocks.map((b, i) => {
        if (b.kind === "fold")
          return (
            <div key={i} className="diff-preview-fold">
              ⋯
            </div>
          );
        const changed = b.kind === "changed";
        return (
          <div className="diff-preview-block" key={i}>
            {(split || changed) && (
              <div>{lines(b.original, b.left, b.removed, changed ? "remove" : undefined)}</div>
            )}
            <div>{lines(b.modified, b.right, b.added, changed ? "add" : undefined)}</div>
          </div>
        );
      })}
    </div>
  );
}
