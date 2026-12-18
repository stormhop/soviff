import { useEffect, useReducer } from "react";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type { DiskFile } from "../editor/document";
import { editorTypography } from "../editor/typography";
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
  const settings = useSettingsStore((s) => s.settings);
  const { collapseUnchanged, wrapLines } = settings;
  const typography = editorTypography(settings, "diff");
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
  const last = blocks.at(-1);
  const maxLine = last ? Math.max(last.left + last.removed, last.right + last.added) - 1 : 0;
  return (
    <div
      className="diff-scroll-preview editor-typography-surface"
      data-split={split || undefined}
      data-wrap={wrapLines || undefined}
      aria-hidden
      style={{
        minHeight: fitted ? "var(--diff-body-height)" : undefined,
        ...typography,
        lineHeight: typography.lineHeight + "px",
        ["--diff-preview-numbers" as string]: Math.max(3, String(maxLine).length) + "ch",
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
              <div>{content.original.content ? lines(b.original, b.left, b.removed, changed ? "remove" : undefined) : "\n"}</div>
            )}
            <div>{content.modified.content ? lines(b.modified, b.right, b.added, changed ? "add" : undefined) : "\n"}</div>
          </div>
        );
      })}
    </div>
  );
}
