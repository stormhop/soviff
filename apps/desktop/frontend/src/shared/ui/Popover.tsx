import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { createPortal } from "react-dom";

type PopoverProps = {
  anchor: HTMLElement | null;
  point?: { x: number; y: number };
  open: boolean;
  onClose: () => void;
  align?: "left" | "right";
  side?: "auto" | "top" | "bottom";
  className?: string;
  children: ReactNode;
};

type Placement = {
  style: CSSProperties;
  placedSide: "top" | "bottom";
};

export function Popover({
  anchor,
  point,
  open,
  onClose,
  align = "left",
  side = "auto",
  className = "",
  children,
}: PopoverProps) {
  const popRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor) {
      setPlacement(null);
      return;
    }

    const compute = () => {
      const rect = point ? new DOMRect(point.x, point.y, 0, 0) : anchor.getBoundingClientRect();
      const popW = popRef.current?.offsetWidth || 280;
      const popH = popRef.current?.offsetHeight || 260;
      const pad = 10;
      const gap = 6;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const spaceBelow = vh - rect.bottom - pad - gap;
      const spaceAbove = rect.top - pad - gap;
      const placeTop =
        side === "top" || (side === "auto" && spaceBelow < popH && spaceAbove > spaceBelow);

      const style: CSSProperties = {
        position: "fixed",
        maxHeight: Math.max(160, Math.floor(placeTop ? spaceAbove : spaceBelow)),
        overflowY: "auto",
      };

      if (placeTop) {
        style.bottom = Math.max(pad, Math.round(vh - rect.top + gap));
      } else {
        style.top = Math.max(pad, Math.round(rect.bottom + gap));
      }

      if (align === "right") {
        const right = Math.max(pad, Math.round(vw - rect.right));
        if (vw - right - popW < pad) {
          style.left = pad;
        } else {
          style.right = right;
        }
      } else {
        style.left = Math.max(pad, Math.min(Math.round(rect.left), Math.round(vw - popW - pad)));
      }

      setPlacement({ style, placedSide: placeTop ? "top" : "bottom" });
    };

    compute();
    window.addEventListener("resize", compute);
    return () => window.removeEventListener("resize", compute);
  }, [open, anchor, point, align, side]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popRef.current?.contains(target)) return;
      if (anchor?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, anchor, onClose]);

  if (!open || !anchor) return null;

  return createPortal(
    <div
      ref={popRef}
      className={`pop ${className}`.trim()}
      data-side={placement?.placedSide ?? (side === "top" ? "top" : "bottom")}
      style={
        placement
          ? placement.style
          : { position: "fixed", top: -9999, left: -9999, visibility: "hidden" }
      }
      role="dialog"
    >
      {children}
    </div>,
    anchor.closest(".hk-window") || document.body,
  );
}
