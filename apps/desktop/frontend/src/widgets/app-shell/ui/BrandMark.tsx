import { useEffect, useRef } from "react";

export function BrandMark({ home = false, className = "" }: { home?: boolean; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const eye = ref.current;
    const tile = eye?.parentElement;
    const area = eye?.closest<HTMLElement>(".chat-start, section");
    if (!eye || !tile || !area || !window.matchMedia) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reset = () => { eye.style.transform = ""; };
    const follow = (event: PointerEvent) => {
      if (reduced.matches || event.pointerType === "touch") return;
      const bounds = tile.getBoundingClientRect();
      const x = event.clientX - bounds.left - bounds.width * 0.79;
      const y = event.clientY - bounds.top - bounds.height * 0.47;
      const distance = Math.max(12, Math.hypot(x, y));
      eye.style.transform = `translate(${x / distance * 40}%, ${y / distance * 40}%)`;
    };
    reduced.addEventListener("change", reset);
    area.addEventListener("pointermove", follow);
    area.addEventListener("pointerleave", reset);
    return () => {
      reduced.removeEventListener("change", reset);
      area.removeEventListener("pointermove", follow);
      area.removeEventListener("pointerleave", reset);
    };
  }, [home]);
  return (
    <span className={`brand-mark ${home ? "brand-home" : ""} ${className}`} aria-hidden="true">
      <span className="brand-tile">
        <img src="/tovvu.png" alt="" draggable={false} />
        {home && <span className="brand-eye" ref={ref} />}
      </span>
    </span>
  );
}
