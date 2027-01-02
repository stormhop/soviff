import { useLayoutEffect, useRef, type RefObject } from "react";
import { useActiveSpace, useSpaces } from "../../../entities/space/model/spaces";
import { motionAllowed, motionTiming } from "../../../shared/ui/moving-pill";

export function useSidebarOpening(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const node = ref.current;
    const opening = open && !wasOpen.current;
    wasOpen.current = open;
    if (!opening || !node || !motionAllowed(node)) return;
    const animation = node.animate([
      { opacity: 0, transform: "translateX(-12px)" },
      { opacity: 1, transform: "translateX(0)" },
    ], { duration: 160, easing: "ease-out" });
    return () => animation.cancel();
  }, [open]);
  return ref;
}

function visibleRows(view: HTMLElement) {
  const box = view.getBoundingClientRect();
  const rows = new Map<string, { el: HTMLElement; top: number }>();
  for (const row of view.querySelectorAll<HTMLElement>("[data-row]")) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= box.top || rect.top >= box.bottom) continue;
    for (const [index, el] of Array.from(row.children).entries()) {
      if (el instanceof HTMLElement) rows.set(row.dataset.row + ":" + index, { el, top: rect.top });
    }
  }
  return rows;
}

export function useSidebarMotion(ref: RefObject<HTMLDivElement | null>, rows: readonly unknown[], disabled: boolean) {
  const current = useActiveSpace();
  const spaces = useSpaces();
  const index = spaces.findIndex(space => space.id === current?.id);
  const previous = useRef(index);
  const snapshot = useRef<ReturnType<typeof visibleRows> | null>(null);
  useLayoutEffect(() => {
    const view = ref.current;
    if (!view || disabled) return;
    let frame = 0;
    function remember(event: Event) {
      if (!view || !(event.target instanceof Element) || !motionAllowed(view)) return;
      if (event instanceof KeyboardEvent && event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (!event.target.closest("[data-row] button[aria-expanded]:not([aria-haspopup]), [data-row] .ws-list-more")) return;
      snapshot.current = visibleRows(view);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { snapshot.current = null; });
    }
    view.addEventListener("click", remember, true);
    view.addEventListener("keydown", remember, true);
    return () => {
      cancelAnimationFrame(frame);
      snapshot.current = null;
      view.removeEventListener("click", remember, true);
      view.removeEventListener("keydown", remember, true);
    };
  }, [ref, disabled]);
  useLayoutEffect(() => {
    const view = ref.current;
    const before = snapshot.current;
    snapshot.current = null;
    const from = previous.current;
    previous.current = index;
    if (!view || disabled || !motionAllowed(view)) return;
    if (from !== index && from >= 0 && index >= 0) {
      view.firstElementChild?.animate([
        { opacity: 0, transform: `translateX(${Math.sign(index - from) * 18}px)` },
        { opacity: 1, transform: "translateX(0)" },
      ], motionTiming(view, "slow"));
    } else if (before) {
      const timing = motionTiming(view, "normal");
      for (const [key, { el, top }] of visibleRows(view)) {
        const old = before.get(key);
        if (!old) el.animate([{ opacity: 0 }, { opacity: 1 }], timing);
        else if (old.top !== top) el.animate([{ translate: `0 ${old.top - top}px` }, { translate: "0 0" }], timing);
      }
    }
  }, [ref, index, rows, disabled]);
}
