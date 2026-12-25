import { monaco } from "./monaco";

const BUTTON_SIZE = 18;
const AUTO_SCROLL_EDGE = 28;
const AUTO_SCROLL_STEP = 12;

export type DiffCommentGutter = monaco.IDisposable & {
  lineAt: (clientY: number) => number | null;
  show: (line: number | null) => void;
};

export function trackDiffCommentGutters(
  node: HTMLElement,
  gutters: { original: DiffCommentGutter; modified: DiffCommentGutter },
  isSplit: () => boolean,
): monaco.IDisposable {
  const show = (side: "original" | "modified" | null, line: number | null) => {
    gutters.original.show(side === "original" ? line : null);
    gutters.modified.show(side === "modified" ? line : null);
  };
  const onMove = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(".diff-add-note-btn")) return;
    if (!target || target.closest(".diff-note-zone, .find-widget")) {
      show(null, null);
      return;
    }
    if (isSplit()) {
      const side = target.closest(".editor.original") ? "original" : "modified";
      show(side, gutters[side].lineAt(event.clientY));
      return;
    }
    const line = gutters.modified.lineAt(event.clientY);
    if (line !== null) show("modified", line);
    else show("original", gutters.original.lineAt(event.clientY));
  };
  const onLeave = () => show(null, null);
  node.addEventListener("mousemove", onMove);
  node.addEventListener("mouseleave", onLeave);
  return {
    dispose() {
      node.removeEventListener("mousemove", onMove);
      node.removeEventListener("mouseleave", onLeave);
    },
  };
}

export function attachDiffCommentGutter({
  editor,
  label,
  onCommit,
  onExistingPinClick,
}: {
  editor: monaco.editor.ICodeEditor;
  label: string;
  onCommit: (range: { start: number; end: number }) => void;
  onExistingPinClick: (line: number, shiftKey: boolean) => boolean;
}): DiffCommentGutter {
  const editorDomNode = editor.getDomNode();
  if (!editorDomNode) return { lineAt: () => null, show: () => {}, dispose: () => {} };

  const scroll = editorDomNode.closest<HTMLElement>(".diff-scroll");
  const header = editorDomNode.closest("article")?.querySelector<HTMLElement>(".diff-section-header");
  const track = editorDomNode.closest<HTMLElement>(".diff-section-body");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "diff-add-note-btn";
  button.setAttribute("aria-label", label);
  button.innerHTML =
    '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>';
  button.style.display = "none";
  editorDomNode.appendChild(button);

  const decorations = editor.createDecorationsCollection();
  let hoverLine: number | null = null;
  let visible = false;
  let lastTop: number | null = null;
  let disposed = false;
  let drag: {
    pointerId: number;
    anchorLine: number;
    focusLine: number;
    clientY: number;
    frame: number | null;
  } | null = null;

  const lineHeight = () => {
    const value = editor.getOption(monaco.editor.EditorOption.lineHeight);
    return typeof value === "number" && value > 0 ? value : 19;
  };

  const probeX = () => {
    const { contentLeft } = editor.getLayoutInfo();
    const { left, width } = editorDomNode.getBoundingClientRect();
    return left + Math.max(1, Math.min(contentLeft + 4, width - 2));
  };

  const clampLine = (line: number) => {
    const count = editor.getModel()?.getLineCount() ?? 1;
    return Math.max(1, Math.min(count, line));
  };

  const setDisplay = (next: boolean) => {
    if (visible === next) return;
    visible = next;
    button.style.display = next ? "flex" : "none";
  };

  const positionAt = (line: number) => {
    const top = Math.round(editor.getTopForLineNumber(line) - editor.getScrollTop() + (lineHeight() - BUTTON_SIZE) / 2);
    if (top < -BUTTON_SIZE / 2 || top > editor.getLayoutInfo().height - BUTTON_SIZE / 2) {
      setDisplay(false);
      return;
    }
    if (lastTop !== top) {
      lastTop = top;
      button.style.top = `${top}px`;
    }
    setDisplay(true);
  };

  const syncDecorations = () => {
    if (disposed || !drag) {
      decorations.clear();
      return;
    }
    const start = Math.min(drag.anchorLine, drag.focusLine);
    const end = Math.max(drag.anchorLine, drag.focusLine);
    decorations.set([
      {
        range: new monaco.Range(start, 1, end, 1),
        options: {
          isWholeLine: true,
          className: "diff-comment-range-highlight",
          marginClassName: "diff-comment-range-margin",
        },
      },
    ]);
  };

  const dragBounds = () => {
    const rect = editorDomNode.getBoundingClientRect();
    if (!scroll) return rect;
    const viewport = scroll.getBoundingClientRect();
    return {
      left: rect.left,
      top: Math.max(rect.top, viewport.top + (header?.offsetHeight ?? 0)),
      bottom: Math.min(rect.bottom, viewport.bottom),
    };
  };

  const resolveLineAtY = (clientY: number, rect = dragBounds()) => {
    if (!editor.getModel()) return null;
    const clampedY = Math.max(rect.top + 1, Math.min(rect.bottom - 1, clientY));
    const line = editor.getTargetAtClientPoint(probeX(), clampedY)?.position?.lineNumber;
    return line ? clampLine(line) : null;
  };

  const stepDrag = () => {
    if (!drag || disposed) return;
    drag.frame = null;
    const rect = dragBounds();
    let scrolled = false;
    let delta = 0;
    if (drag.clientY < rect.top + AUTO_SCROLL_EDGE) {
      delta = -AUTO_SCROLL_STEP;
    } else if (drag.clientY > rect.bottom - AUTO_SCROLL_EDGE) {
      delta = AUTO_SCROLL_STEP;
    }
    if (delta !== 0 && scroll && track) {
      const current = scroll.scrollTop;
      const bounds = track.getBoundingClientRect();
      const available = delta > 0 ? bounds.bottom - rect.bottom : rect.top - bounds.top;
      if (available > 0) scroll.scrollTop += Math.sign(delta) * Math.min(Math.abs(delta), available);
      scrolled = current !== scroll.scrollTop;
    } else if (delta !== 0) {
      const maxScroll = Math.max(0, editor.getScrollHeight() - editor.getLayoutInfo().height);
      const current = editor.getScrollTop();
      const next = Math.max(0, Math.min(maxScroll, current + delta));
      if (next !== current) {
        editor.setScrollTop(next);
        scrolled = true;
      }
    }
    const line = resolveLineAtY(drag.clientY, rect);
    if (line !== null && line !== drag.focusLine) {
      drag.focusLine = line;
      hoverLine = line;
      positionAt(line);
      syncDecorations();
    }
    if (scrolled && drag) scheduleFrame();
  };

  const scheduleFrame = () => {
    if (!drag || drag.frame !== null || disposed) return;
    drag.frame = requestAnimationFrame(stepDrag);
  };

  const stopDrag = () => {
    const active = drag;
    if (!active) return;
    drag = null;
    if (active.frame !== null) cancelAnimationFrame(active.frame);
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointercancel", onPointerCancel);
    document.removeEventListener("lostpointercapture", onPointerCancel);
    window.removeEventListener("keydown", onKeyDown, true);
    if (typeof editorDomNode.releasePointerCapture === "function") {
      try {
        editorDomNode.releasePointerCapture(active.pointerId);
      } catch {}
    }
    button.style.pointerEvents = "";
    editorDomNode.classList.remove("diff-comment-range-dragging");
    decorations.clear();
  };

  const commitRange = (start: number, end: number) => {
    const normalizedStart = clampLine(Math.min(start, end));
    const normalizedEnd = clampLine(Math.max(start, end));
    editor.setPosition({ lineNumber: normalizedEnd, column: 1 });
    onCommit({ start: normalizedStart, end: normalizedEnd });
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.clientY = event.clientY;
    scheduleFrame();
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.clientY = event.clientY;
    const line = resolveLineAtY(drag.clientY);
    if (line !== null) drag.focusLine = line;
    const anchor = drag.anchorLine;
    const focus = drag.focusLine;
    stopDrag();
    const start = Math.min(anchor, focus);
    const end = Math.max(anchor, focus);
    if (start === end) {
      if (onExistingPinClick(start, event.shiftKey)) return;
      const prior = editor.getPosition()?.lineNumber;
      if (event.shiftKey && prior) {
        commitRange(prior, start);
        return;
      }
    }
    commitRange(start, end);
  };

  const onPointerCancel = (event: Event) => {
    if (!drag) return;
    if ("pointerId" in event && (event as PointerEvent).pointerId !== drag.pointerId) return;
    stopDrag();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (drag && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      stopDrag();
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    if (drag || disposed || event.button !== 0 || event.pointerType === "touch" || event.ctrlKey) return;
    if (!(event.target instanceof Node) || !button.contains(event.target)) return;
    if (hoverLine === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (typeof editorDomNode.setPointerCapture === "function") {
      try {
        editorDomNode.setPointerCapture(event.pointerId);
      } catch {}
    }
    drag = {
      pointerId: event.pointerId,
      anchorLine: hoverLine,
      focusLine: hoverLine,
      clientY: event.clientY,
      frame: null,
    };
    button.style.pointerEvents = "none";
    editorDomNode.classList.add("diff-comment-range-dragging");
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", onPointerCancel);
    document.addEventListener("lostpointercapture", onPointerCancel);
    window.addEventListener("keydown", onKeyDown, true);
    syncDecorations();
  };

  const onMouseDown = (event: MouseEvent) => {
    if (drag) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const onButtonClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.detail === 0 && hoverLine !== null) {
      if (onExistingPinClick(hoverLine, event.shiftKey)) return;
      const prior = editor.getPosition()?.lineNumber;
      if (event.shiftKey && prior) commitRange(prior, hoverLine);
      else commitRange(hoverLine, hoverLine);
    }
  };

  editorDomNode.addEventListener("pointerdown", onPointerDown, true);
  editorDomNode.addEventListener("mousedown", onMouseDown, true);
  button.addEventListener("click", onButtonClick);

  const subscriptions = [
    editor.onDidScrollChange(() => {
      if (!drag && !disposed && hoverLine !== null) positionAt(hoverLine);
    }),
    editor.onDidLayoutChange(() => {
      if (!drag && !disposed && hoverLine !== null) positionAt(hoverLine);
    }),
  ];

  return {
    lineAt(clientY) {
      if (disposed || !editor.getModel()) return null;
      const target = editor.getTargetAtClientPoint(probeX(), clientY);
      const { CONTENT_VIEW_ZONE, GUTTER_VIEW_ZONE } = monaco.editor.MouseTargetType;
      if (!target?.position || target.type === CONTENT_VIEW_ZONE || target.type === GUTTER_VIEW_ZONE) return null;
      return clampLine(target.position.lineNumber);
    },
    show(line) {
      if (drag || disposed) return;
      hoverLine = line;
      if (line === null) setDisplay(false);
      else positionAt(line);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopDrag();
      subscriptions.forEach((sub) => sub.dispose());
      editorDomNode.removeEventListener("pointerdown", onPointerDown, true);
      editorDomNode.removeEventListener("mousedown", onMouseDown, true);
      button.removeEventListener("click", onButtonClick);
      decorations.clear();
      button.remove();
    },
  };
}
