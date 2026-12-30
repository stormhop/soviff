import { useEffect } from "react";

export function useEscapeBack(onBack?: () => void, first = false) {
  useEffect(() => {
    if (!onBack) return;
    function close(e: KeyboardEvent) {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')
      )
        return;
      if (
        e.target instanceof Element &&
        e.target.closest("input, textarea, [contenteditable=true], .task-agent-panel")
      )
        return;
      if (first) e.preventDefault();
      onBack?.();
    }
    window.addEventListener("keydown", close, first);
    return () => window.removeEventListener("keydown", close, first);
  }, [onBack, first]);
}
