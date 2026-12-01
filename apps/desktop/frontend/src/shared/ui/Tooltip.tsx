import { useEffect, useState } from "react";
import { formatKeys } from "../../app/platform";

type TipState = {
  text: string;
  keys: string[];
  x: number;
  y: number;
  below: boolean;
};

export function TooltipLayer() {
  const [tip, setTip] = useState<TipState | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let currentEl: HTMLElement | null = null;

    const clear = () => {
      if (timer) window.clearTimeout(timer);
      timer = undefined;
      currentEl = null;
      setTip(null);
    };

    const onOver = (e: MouseEvent) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-tip]");
      if (!target) {
        if (currentEl) clear();
        return;
      }
      if (target === currentEl) return;
      clear();
      currentEl = target;
      const text = target.dataset.tip || "";
      if (!text) return;
      const keys = target.dataset.k ? target.dataset.k.split(",").filter(Boolean) : [];
      timer = window.setTimeout(() => {
        if (currentEl !== target) return;
        const rect = target.getBoundingClientRect();
        const below = rect.top < 46;
        const x = Math.max(80, Math.min(rect.left + rect.width / 2, window.innerWidth - 80));
        const y = below ? rect.bottom + 8 : rect.top - 8;
        setTip({ text, keys, x, y, below });
      }, 360);
    };

    const onOut = (e: MouseEvent) => {
      const related = e.relatedTarget as HTMLElement | null;
      if (currentEl && related && currentEl.contains(related)) return;
      if (currentEl) clear();
    };

    document.addEventListener("mouseover", onOver);
    document.addEventListener("mouseout", onOut);
    document.addEventListener("mousedown", clear);
    document.addEventListener("keydown", clear);
    return () => {
      clear();
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("mouseout", onOut);
      document.removeEventListener("mousedown", clear);
      document.removeEventListener("keydown", clear);
    };
  }, []);

  if (!tip) return null;

  return (
    <div
      className="tip floating-tooltip" style={{ left: tip.x, top: tip.y, transform: tip.below ? "translate(-50%, 0)" : "translate(-50%, -100%)" }}
    >
      <span>{tip.text}</span>
      {tip.keys.length > 0 && <span className="kbd">{formatKeys(tip.keys)}</span>}
    </div>
  );
}
