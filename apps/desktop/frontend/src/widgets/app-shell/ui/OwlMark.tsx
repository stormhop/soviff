import { useEffect, useRef } from "react";

export function OwlMark({ home = false, className = "" }: { home?: boolean; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    const area = svg?.closest<HTMLElement>(".chat-start, section");
    const eyes = svg?.querySelector<SVGGElement>(".owl-eyes");
    if (!home || !svg || !area || !eyes || !window.matchMedia) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reset = () => { eyes.style.transform = ""; };
    const follow = (event: PointerEvent) => {
      if (reduced.matches || event.pointerType === "touch") return;
      const bounds = svg.getBoundingClientRect();
      const x = event.clientX - bounds.left - bounds.width / 2;
      const y = event.clientY - bounds.top - bounds.height / 2;
      const d = Math.max(12, Math.hypot(x, y));
      eyes.style.transform = `translate(${x / d * 5}px, ${y / d * 3}px)`;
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
    <span className={`owl-mark ${home ? "owl-home" : ""} ${className}`} aria-hidden="true">
      <svg ref={ref} viewBox="0 7 100 100" focusable="false" fill="currentColor">
        <g className="owl-lid">
          <path d="M6 35L47 44A22 22 0 1 1 6 35ZM94 35L53 44A22 22 0 1 0 94 35Z" />
          <g className="owl-eyes">
            <circle cx="29" cy="52" r="9" />
            <circle cx="74" cy="52" r="9" />
          </g>
        </g>
        <path d="M50 62l6.5 8.5-6.5 12-6.5-12z" />
      </svg>
    </span>
  );
}
