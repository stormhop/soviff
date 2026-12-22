import { useRef } from "react";
import { usingKeyboard } from "../../../shared/lib/last-input";

export function usePickerFocus(focusComposer: () => void) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const reason = useRef<"picked" | "outside" | null>(null);
  return {
    triggerRef,
    notePick() {
      reason.current = "picked";
    },
    onInteractOutside({ target }: Event) {
      if (!triggerRef.current?.contains(target as Node)) reason.current = "outside";
    },
    onCloseAutoFocus(event: Event) {
      const closedBy = reason.current;
      reason.current = null;
      const movedOn = closedBy === "outside" && document.activeElement !== document.body;
      const triggerGone = !triggerRef.current?.getClientRects().length;
      if (!movedOn && (closedBy === "picked" || triggerGone)) {
        event.preventDefault();
        focusComposer();
      } else if (!usingKeyboard()) event.preventDefault();
    },
  };
}
