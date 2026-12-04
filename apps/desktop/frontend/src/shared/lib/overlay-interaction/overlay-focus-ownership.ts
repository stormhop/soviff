const overlayParents = new WeakMap<HTMLElement, () => HTMLElement | null>();
const dismissedOwners = new WeakSet<HTMLElement>();
const listeners = new Set<() => void>();

type FocusEventHandler = (event: Event) => void;

const closeListeners = new Set<(owner: HTMLElement | null) => void>();

export function registerOverlayFocusOwner(
  owner: HTMLElement,
  parent?: () => HTMLElement | null,
): void {
  if (parent) {
    overlayParents.set(owner, parent);
  } else {
    overlayParents.delete(owner);
  }
  dismissedOwners.delete(owner);
  queueMicrotask(() => listeners.forEach((listener) => listener()));
}

export function handleOverlayCloseAutoFocus(
  event: Event,
  handler?: FocusEventHandler,
): void {
  const owner = event.target;
  handler?.(event);

  queueMicrotask(() => {
    if (owner instanceof HTMLElement) {
      dismissedOwners.add(owner);
    }
    listeners.forEach((listener) => listener());
    const closed = owner instanceof HTMLElement ? owner : null;
    closeListeners.forEach((listener) => listener(closed));
  });
}
