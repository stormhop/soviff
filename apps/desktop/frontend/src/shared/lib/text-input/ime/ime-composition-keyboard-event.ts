import {
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

type ImeKeyboardEvent = {
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
};

export function isImeOwnedKeyboardEvent<KeyEvent extends ImeKeyboardEvent>(
  event: KeyEvent,
): boolean {
  return (
    event.isComposing === true ||
    event.keyCode === 229 ||
    event.nativeEvent?.isComposing === true ||
    event.nativeEvent?.keyCode === 229
  );
}

function isEnterOrUnknownCode(code: string | undefined): boolean {
  return (
    !code ||
    code === "Unidentified" ||
    code === "Enter" ||
    code === "NumpadEnter"
  );
}

type ImeEnterGestureEvent = Pick<
  ReactKeyboardEvent,
  "key" | "keyCode" | "nativeEvent"
> & {
  code?: string;
};

export function useImeEnterGestureOwnership(): {
  isComposing: () => boolean;
  ownsKeyDown: (event: ImeEnterGestureEvent) => boolean;
  reset: () => void;
  setComposing: (active: boolean) => void;
} {
  const composingRef = useRef(false);

  return useMemo(
    () => ({
      isComposing: () => composingRef.current,
      ownsKeyDown: (event: ImeEnterGestureEvent): boolean =>
        (event.key === "Enter" ||
          (event.key === "Process" && isEnterOrUnknownCode(event.code))) &&
        (composingRef.current || isImeOwnedKeyboardEvent(event)),
      reset: () => {
        composingRef.current = false;
      },
      setComposing: (active: boolean) => {
        composingRef.current = active;
      },
    }),
    [],
  );
}
