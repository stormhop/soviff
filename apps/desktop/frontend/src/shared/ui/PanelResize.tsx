import { useRef, useState, type KeyboardEvent } from "react";

type PanelSide = "left" | "right" | "dock";

const config: Record<
  PanelSide,
  {
    key: string;
    cssVar: string;
    initial: number;
    min: number;
    max: number;
    sign: number;
    handleSide: "left" | "right";
    label: string;
  }
> = {
  left: {
    key: "review-width-left",
    cssVar: "--review-left-width",
    initial: 245,
    min: 180,
    max: 480,
    sign: 1,
    handleSide: "left",
    label: "Resize file list",
  },
  right: {
    key: "review-width-right",
    cssVar: "--review-right-width",
    initial: 285,
    min: 180,
    max: 480,
    sign: -1,
    handleSide: "right",
    label: "Resize review panel",
  },
  dock: {
    key: "split-diff-dock-width",
    cssVar: "--split-diff-width",
    initial: 520,
    min: 320,
    max: 860,
    sign: -1,
    handleSide: "right",
    label: "Resize split diff panel",
  },
};

export function PanelResize({ side }: { side: PanelSide }) {
  const cfg = config[side];
  const [width, setWidth] = useState(
    () => Number(localStorage.getItem(cfg.key)) || cfg.initial,
  );
  const drag = useRef<{ x: number; width: number } | null>(null);
  function apply(value: number, save: boolean) {
    const next = Math.max(cfg.min, Math.min(Math.round(value), cfg.max));
    document.documentElement.style.setProperty(cfg.cssVar, `${next}px`);
    setWidth(next);
    if (save) localStorage.setItem(cfg.key, String(next));
  }
  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home")
      return;
    e.preventDefault();
    apply(
      e.key === "Home"
        ? cfg.initial
        : width + (e.key === "ArrowRight" ? 20 : -20) * cfg.sign,
      true,
    );
  }
  return (
    <div
      className={`resize-handle ${cfg.handleSide}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={cfg.label}
      aria-valuemin={cfg.min}
      aria-valuemax={cfg.max}
      aria-valuenow={width}
      tabIndex={0}
      onKeyDown={keyDown}
      onDoubleClick={() => apply(cfg.initial, true)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        drag.current = {
          x: e.clientX,
          width: e.currentTarget.parentElement!.getBoundingClientRect().width,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        if (drag.current)
          apply(
            drag.current.width + (e.clientX - drag.current.x) * cfg.sign,
            false,
          );
      }}
      onLostPointerCapture={() => {
        if (drag.current)
          localStorage.setItem(
            cfg.key,
            document.documentElement.style
              .getPropertyValue(cfg.cssVar)
              .replace("px", "") || String(width),
          );
        drag.current = null;
      }}
    />
  );
}

export function restorePanelWidths() {
  for (const cfg of Object.values(config)) {
    const width = Number(localStorage.getItem(cfg.key));
    if (width >= cfg.min && width <= cfg.max)
      document.documentElement.style.setProperty(cfg.cssVar, `${width}px`);
  }
}
