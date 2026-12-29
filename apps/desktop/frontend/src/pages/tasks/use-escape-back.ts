import { useEffect } from "react";

export function useEscapeBack(onBack?: () => void) {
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
      onBack?.();
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onBack]);
}
