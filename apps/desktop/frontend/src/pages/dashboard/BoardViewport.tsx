import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { getWheelScrollDeltaY } from "../../shared/lib/wheel-scroll-delta";

export function BoardViewport({ label, children, gridStyle, fit }: { label: string; children: ReactNode; gridStyle?: CSSProperties; fit?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = ref.current;
    if (!viewport) return;
    const scrollAcross = (event: WheelEvent) => {
      if (event.ctrlKey || viewport.scrollWidth <= viewport.clientWidth) return;
      const delta = event.shiftKey
        ? event.deltaX || event.deltaY
        : Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : 0;
      if (!delta) return;
      event.preventDefault();
      viewport.scrollLeft += getWheelScrollDeltaY(
        { deltaMode: event.deltaMode, deltaY: delta },
        viewport.clientWidth,
      );
    };
    viewport.addEventListener("wheel", scrollAcross, { passive: false });
    return () => viewport.removeEventListener("wheel", scrollAcross);
  }, []);
  return (
    <div ref={ref} className="board-viewport scrollbar-sleek scrollbar-sleek-persistent" role="region" aria-label={label} tabIndex={0}>
      <div className="agent-board" data-fit={fit || undefined} style={gridStyle}>{children}</div>
    </div>
  );
}
