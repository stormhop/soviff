import { useRef, type ComponentProps, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent } from "react";

const PROCESS_KEY = 229;

export function isComposing(event: KeyboardEvent | ReactKeyboardEvent) {
  const native = "nativeEvent" in event ? event.nativeEvent : event;
  return native.isComposing || native.keyCode === PROCESS_KEY;
}

export function escapeOutsideIme(handler?: (event: KeyboardEvent) => void) {
  return (event: KeyboardEvent) => (isComposing(event) ? event.preventDefault() : handler?.(event));
}

export function useImeFieldProps<T extends HTMLElement>(props: HTMLAttributes<T>) {
  const composing = useRef(false);
  const track = <E,>(active: boolean, next?: (event: E) => void) => (event: E) => {
    composing.current = active;
    next?.(event);
  };
  return {
    onCompositionStart: track(true, props.onCompositionStart),
    onCompositionEnd: track(false, props.onCompositionEnd),
    onBlur: track(false, props.onBlur),
    onKeyDown(event: ReactKeyboardEvent<T>) {
      if (composing.current || isComposing(event)) event.stopPropagation();
      else props.onKeyDown?.(event);
    },
  } satisfies HTMLAttributes<T>;
}

export function ImeInput(props: ComponentProps<"input">) {
  return <input {...props} {...useImeFieldProps(props)} />;
}

export function ImeTextarea(props: ComponentProps<"textarea">) {
  return <textarea {...props} {...useImeFieldProps(props)} />;
}
