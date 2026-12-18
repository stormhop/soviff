import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { monaco } from "../editor/monaco";
import type { Anchor } from "../editor/DiffSurface";

export function NoteZone({
  editor,
  anchor,
  projectedLine,
  drafting = false,
  focus = false,
  children,
}: {
  editor: monaco.editor.ICodeEditor;
  anchor: Anchor;
  projectedLine?: number;
  drafting?: boolean;
  focus?: boolean;
  children: ReactNode;
}) {
  const [node] = useState(() => document.createElement("div"));
  const { start, end } = anchor;

  useLayoutEffect(() => {
    const model = editor.getModel();
    const host = editor.getDomNode();
    const card = node.firstElementChild as HTMLElement;
    if (!host || !model || !card) return;
    const line = Math.min(projectedLine ?? end, model.getLineCount());
    const margin = document.createElement("div");
    node.className = "diff-note-zone";
    margin.className = "diff-note-margin";
    const layer = host.querySelector(".overflow-guard > .monaco-scrollable-element") ?? host;
    layer.appendChild(node);
    const layout = () => {
      node.style.width = Math.max(0, editor.getLayoutInfo().contentWidth - 24) + "px";
    };
    layout();
    const zone: monaco.editor.IViewZone = {
      afterLineNumber: line,
      ordinal: projectedLine === undefined ? 9999 : 10001,
      domNode: document.createElement("div"),
      marginDomNode: drafting ? margin : undefined,
      heightInPx: node.offsetHeight,
      showInHiddenAreas: true,
      onDomNodeTop: (top) => {
        node.style.transform = "translateY(" + top + "px)";
        node.style.visibility = top < -zone.heightInPx! ? "hidden" : "";
      },
    };
    let id: string;
    editor.changeViewZones((accessor) => {
      id = accessor.addZone(zone);
    });
    const highlight = drafting && projectedLine === undefined && editor.createDecorationsCollection([{
      range: new monaco.Range(Math.min(start, line), 1, line, 1),
      options: {
        isWholeLine: true,
        className: "diff-comment-range-highlight",
        marginClassName: "diff-comment-range-margin",
      },
    }]);
    const resize = () => {
      const height = node.offsetHeight;
      if (!height || !editor.getModel() || zone.heightInPx === height) return;
      zone.heightInPx = height;
      editor.changeViewZones((accessor) => accessor.layoutZone(id));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    const layoutChange = editor.onDidLayoutChange(layout);
    let frame = 0;
    if (drafting && focus) {
      const scroll = host.closest<HTMLElement>(".diff-scroll");
      editor.render();
      resize();
      const reveal = () => {
        const viewport = (scroll ?? host).getBoundingClientRect();
        const top = !node.style.visibility
          ? card.getBoundingClientRect().top
          : host.getBoundingClientRect().top + editor.getBottomForLineNumber(Math.max(1, line)) - editor.getScrollTop();
        const bottom = top + (card.offsetHeight || zone.heightInPx!) + 12;
        const delta = Math.min(bottom - viewport.bottom, top - viewport.top - 48);
        if (delta > 0) {
          if (scroll) scroll.scrollTop += delta;
          else editor.setScrollTop(editor.getScrollTop() + delta, monaco.editor.ScrollType.Immediate);
          editor.render();
        }
        card.querySelector("textarea")?.focus({ preventScroll: true });
      };
      reveal();
      frame = requestAnimationFrame(reveal);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      layoutChange.dispose();
      node.remove();
      if (editor.getModel() !== model) return;
      if (highlight) highlight.clear();
      editor.changeViewZones((accessor) => accessor.removeZone(id));
    };
  }, [node, editor, start, end, projectedLine, drafting, focus]);

  return createPortal(children, node);
}
