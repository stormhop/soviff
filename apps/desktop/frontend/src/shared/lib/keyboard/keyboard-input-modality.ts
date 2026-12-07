type FocusModality = "keyboard" | "pointer" | "virtual";

let modality: FocusModality | null = null;
let lastPointerWasTouch = false;
let inputSinceLastFocus = false;
let windowBlurredSinceLastFocus = false;
let scriptFocusDepth = 0;
let stopTracking: (() => void) | null = null;

function onKeyDown(event: KeyboardEvent): void {
  inputSinceLastFocus = true;
  lastPointerWasTouch = false;

  if (event.key === "Tab" || event.key.startsWith("Arrow")) {
    document.documentElement.removeAttribute("data-pointer-focus");
  }

  if (!event.metaKey && !event.ctrlKey && !event.altKey) {
    modality = "keyboard";
  }
}

function onPointerDown(event: MouseEvent): void {
  inputSinceLastFocus = true;
  modality = "pointer";
  document.documentElement.setAttribute("data-pointer-focus", "");

  if ("pointerType" in event) {
    lastPointerWasTouch = event.pointerType === "touch";
  }
}

function onPointerUp(): void {
  setTimeout(() => {
    inputSinceLastFocus = false;
  }, 0);
}

function onFocusIn(): void {
  if (
    !inputSinceLastFocus &&
    !windowBlurredSinceLastFocus &&
    scriptFocusDepth === 0
  ) {
    modality = "virtual";
    document.documentElement.removeAttribute("data-pointer-focus");
  }
  inputSinceLastFocus = false;
  windowBlurredSinceLastFocus = false;
}

function startTracking(target: Window & typeof globalThis): () => void {
  const onWindowBlur = (event: FocusEvent): void => {
    if (event.target === target) {
      windowBlurredSinceLastFocus = true;
    }
  };
  const prototype = target.HTMLElement.prototype;
  const nativeFocus = prototype.focus;

  const trackedFocus = function (
    this: HTMLElement,
    options?: FocusOptions,
  ): void {
    scriptFocusDepth += 1;
    try {
      nativeFocus.call(this, options);
    } finally {
      scriptFocusDepth -= 1;
    }
  };
  prototype.focus = trackedFocus;

  target.addEventListener("keydown", onKeyDown, true);
  target.addEventListener("pointerdown", onPointerDown, true);
  target.addEventListener("mousedown", onPointerDown, true);
  target.addEventListener("pointerup", onPointerUp, true);

  target.addEventListener("pointercancel", onPointerUp, true);
  target.addEventListener("focusin", onFocusIn, true);
  target.addEventListener("blur", onWindowBlur, true);
  return () => {
    target.removeEventListener("keydown", onKeyDown, true);
    target.removeEventListener("pointerdown", onPointerDown, true);
    target.removeEventListener("mousedown", onPointerDown, true);
    target.removeEventListener("pointerup", onPointerUp, true);
    target.removeEventListener("pointercancel", onPointerUp, true);
    target.removeEventListener("focusin", onFocusIn, true);
    target.removeEventListener("blur", onWindowBlur, true);
    if (prototype.focus === trackedFocus) {
      prototype.focus = nativeFocus;
    }
  };
}

function stopFocusModalityTracking(): void {
  stopTracking?.();
  stopTracking = null;
}

if (
  typeof window !== "undefined" &&
  typeof window.addEventListener === "function" &&
  typeof window.HTMLElement === "function"
) {
  stopTracking = startTracking(window);
}

if (import.meta.hot) {
  import.meta.hot.dispose(stopFocusModalityTracking);
}

export function lastPressWasTouch(): boolean {
  return modality === "pointer" && lastPointerWasTouch;
}

export function isKeyboardOrVirtualFocus(): boolean {
  return modality === "keyboard" || modality === "virtual";
}
