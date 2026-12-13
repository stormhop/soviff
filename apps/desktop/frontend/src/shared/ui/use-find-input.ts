import { useEffect, useRef } from "react";

export function useFindInput() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function focus(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey) return;
      if (!(event.metaKey || event.ctrlKey) || (event.code !== "KeyF" && event.key.toLowerCase() !== "f")) return;
      if (
        !ref.current ||
        ref.current.closest("[inert]") ||
        document.querySelector('[role="dialog"], [role="alertdialog"], .settings-layout')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      ref.current.focus({ preventScroll: true });
      ref.current.select();
    }
    window.addEventListener("keydown", focus, true);
    return () => window.removeEventListener("keydown", focus, true);
  }, []);
  return ref;
}
