import { useLayoutEffect } from "react";

const positions = new Map<string, number>();
const maxPositions = 128;

export function usePanelScroll(element: HTMLElement | null, key: string, ready: boolean) {
  useLayoutEffect(() => {
    if (!element || !ready) return;
    if (!key) {
      element.scrollTop = 0;
      return;
    }
    const target = positions.get(key) ?? 0;
    let pending = 0;
    const save = () => {
      if (pending || !element.clientHeight) return;
      positions.delete(key);
      if (element.scrollTop > 0) positions.set(key, element.scrollTop);
      if (positions.size > maxPositions) positions.delete(positions.keys().next().value!);
    };
    const stop = () => {
      cancelAnimationFrame(pending);
      pending = 0;
    };
    element.scrollTop = target;
    if (element.scrollTop + 1 < target) {
      pending = requestAnimationFrame(() => {
        pending = 0;
        element.scrollTop = target;
      });
    }
    element.addEventListener("scroll", save, { passive: true });
    element.addEventListener("wheel", stop, { passive: true });
    element.addEventListener("pointerdown", stop);
    return () => {
      stop();
      element.removeEventListener("scroll", save);
      element.removeEventListener("wheel", stop);
      element.removeEventListener("pointerdown", stop);
    };
  }, [element, key, ready]);
}
