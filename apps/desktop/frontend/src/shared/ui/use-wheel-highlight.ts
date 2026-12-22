import { useEffect, useState, type Ref } from "react";
import { useComposedRefs } from "radix-ui/internal";

const items = "[role^=menuitem]:not([data-disabled])";
const fields = "input, textarea, [contenteditable=true]";

export function useWheelHighlight(outer?: Ref<HTMLDivElement>) {
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menu) return;
    let pointer: [number, number] | null = null;
    let frame = 0;
    const follow = () => {
      frame = 0;
      if (!pointer || menu.dataset.state === "closed" || document.activeElement?.matches(fields)) return;
      const hit = document.elementFromPoint(...pointer);
      if (!hit || !menu.contains(hit)) return;
      const target = hit.closest<HTMLElement>(items) ?? menu;
      if (!target.contains(document.activeElement) || target === menu) target.focus({ preventScroll: true });
    };
    const controller = new AbortController();
    const options = { capture: true, passive: true, signal: controller.signal };
    menu.addEventListener("wheel", (event) => { pointer = [event.clientX, event.clientY]; }, options);
    menu.addEventListener("scroll", () => { if (pointer) frame ||= requestAnimationFrame(follow); }, options);
    for (const type of ["keydown", "pointerleave"]) menu.addEventListener(type, () => { pointer = null; }, options);
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
    };
  }, [menu]);
  return useComposedRefs(outer, setMenu);
}
