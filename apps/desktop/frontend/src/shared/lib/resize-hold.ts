let depth = 0;
const startListeners = new Set<() => void>();
const endListeners = new Set<() => void>();

function notify(listeners: Set<() => void>) {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {}
  }
}

export function beginResizeHold() {
  depth += 1;
  if (depth === 1) notify(startListeners);
}

export function endResizeHold() {
  if (depth <= 0) return;
  depth -= 1;
  if (depth === 0) notify(endListeners);
}

export function isResizeHeld() {
  return depth > 0;
}

export function onResizeHoldEnd(listener: () => void) {
  endListeners.add(listener);
  return () => {
    endListeners.delete(listener);
  };
}

export const RESIZE_HOLD_STEP_PX = 20;

export function holdWidthWhileResizing(pane: HTMLElement | null, frame: HTMLElement | null) {
  if (!pane || !frame || typeof ResizeObserver === "undefined") return;
  let held = 0;
  const hold = () => {
    frame.style.width = "";
    held = pane.clientWidth;
    const exact = frame.getBoundingClientRect().width || held;
    if (exact) frame.style.width = `${exact}px`;
  };
  const release = () => {
    held = 0;
    frame.style.width = "";
  };
  const observer = new ResizeObserver(() => {
    if (!isResizeHeld() || !pane.clientWidth) return;
    if (!held || Math.abs(pane.clientWidth - held) > RESIZE_HOLD_STEP_PX) hold();
  });
  observer.observe(pane);
  startListeners.add(hold);
  endListeners.add(release);
  return () => {
    observer.disconnect();
    startListeners.delete(hold);
    endListeners.delete(release);
    release();
  };
}
