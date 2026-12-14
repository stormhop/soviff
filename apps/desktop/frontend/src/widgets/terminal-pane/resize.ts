import type { IMarker, Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";

export const MIN_TERMINAL_WIDTH_PX = 48;
export const MIN_TERMINAL_HEIGHT_PX = 24;
export const MIN_TERMINAL_COLS = 8;
export const MIN_TERMINAL_ROWS = 4;

// Global split-drag resize hold: prevents spamming SIGWINCH to PTYs while dragging dividers.
let holdDepth = 0;
const releaseListeners = new Set<() => void>();

export function beginTerminalResizeHold() {
  holdDepth += 1;
}

export function endTerminalResizeHold() {
  if (holdDepth <= 0) return;
  holdDepth -= 1;
  if (holdDepth === 0) {
    for (const cb of Array.from(releaseListeners)) {
      try {
        cb();
      } catch {}
    }
  }
}

export function isTerminalResizeHeld() {
  return holdDepth > 0;
}

export function onTerminalResizeHoldEnd(cb: () => void): () => void {
  releaseListeners.add(cb);
  return () => {
    releaseListeners.delete(cb);
  };
}

export type ScrollAnchor = {
  bufferType: "normal" | "alternate";
  wasAtBottom: boolean;
  viewportY: number;
  marker?: IMarker;
};

export function captureScrollAnchor(term: Terminal): ScrollAnchor {
  const buf = term.buffer.active;
  const bufferType = buf.type === "alternate" ? "alternate" : "normal";
  const wasAtBottom = buf.viewportY >= buf.baseY;
  let marker: IMarker | undefined;
  if (bufferType === "normal" && !wasAtBottom) {
    try {
      const cursorAbsY = buf.baseY + buf.cursorY;
      marker = term.registerMarker(buf.viewportY - cursorAbsY);
    } catch {
      marker = undefined;
    }
  }
  return {
    bufferType,
    wasAtBottom,
    viewportY: buf.viewportY,
    marker,
  };
}

export function restoreScrollAnchor(term: Terminal, anchor: ScrollAnchor) {
  try {
    const buf = term.buffer.active;
    if (anchor.bufferType === "alternate" || buf.type !== anchor.bufferType) {
      return;
    }
    if (anchor.wasAtBottom) {
      term.scrollToBottom();
      return;
    }
    const targetLine =
      anchor.marker && !anchor.marker.isDisposed && anchor.marker.line >= 0
        ? anchor.marker.line
        : anchor.viewportY;
    term.scrollToLine(Math.max(0, Math.min(targetLine, buf.baseY)));
  } catch {
    // Ignore transient renderer dimension errors during hidden layout transitions.
  } finally {
    try {
      anchor.marker?.dispose();
    } catch {}
  }
}

export function safeFit(
  el: HTMLElement,
  term: Terminal,
  fitAddon: FitAddon,
): { cols: number; rows: number } | null {
  if (
    el.clientWidth < MIN_TERMINAL_WIDTH_PX ||
    el.clientHeight < MIN_TERMINAL_HEIGHT_PX
  ) {
    return null;
  }
  let proposed: { cols: number; rows: number } | undefined;
  try {
    proposed = fitAddon.proposeDimensions();
  } catch {
    return null;
  }
  if (
    !proposed ||
    proposed.cols < MIN_TERMINAL_COLS ||
    proposed.rows < MIN_TERMINAL_ROWS
  ) {
    return null;
  }
  if (proposed.cols === term.cols && proposed.rows === term.rows) {
    return { cols: term.cols, rows: term.rows };
  }
  const anchor = captureScrollAnchor(term);
  try {
    fitAddon.fit();
  } catch {
    try {
      anchor.marker?.dispose();
    } catch {}
    return null;
  }
  restoreScrollAnchor(term, anchor);
  return { cols: term.cols, rows: term.rows };
}
