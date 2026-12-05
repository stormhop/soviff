type FocusTarget = "composer" | "commit" | "settings-search";

const handlers = new Map<FocusTarget, () => void>();
const pending = new Set<FocusTarget>();

export function registerFocusHandler(target: FocusTarget, fn: () => void): () => void {
  handlers.set(target, fn);
  if (pending.has(target)) {
    pending.delete(target);
    requestAnimationFrame(() => fn());
  }
  return () => {
    if (handlers.get(target) === fn) handlers.delete(target);
  };
}

export function requestFocus(target: FocusTarget) {
  const fn = handlers.get(target);
  if (fn) {
    requestAnimationFrame(() => fn());
  } else {
    pending.add(target);
  }
}
