import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { msg } from "../../shared/i18n/use-translate";

const key = "soviff.right.split";
const defaultRatio = 56;
const limits = (height: number) => ({
  min: Math.min(42, Math.max(15, Math.ceil(15000 / height))),
  max: Math.max(50, Math.min(85, Math.floor(100 - 21400 / height))),
});
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

function readRatio() {
  try {
    const saved = Number(localStorage.getItem(key));
    if (Number.isFinite(saved) && saved >= 15 && saved <= 85) return saved;
  } catch {}
  return defaultRatio;
}

export function PanelDivider() {
  const ref = useRef<HTMLDivElement>(null);
  const cancel = useRef<(() => void) | null>(null);
  const [ratio, setRatio] = useState(readRatio);
  const [{ min, max }, setLimits] = useState({ min: 15, max: 85 });
  const value = clamp(ratio, min, max);

  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    function resize() {
      if (!parent?.clientHeight) return;
      const next = limits(parent.clientHeight);
      setLimits((prior) => next.min === prior.min && next.max === prior.max ? prior : next);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(parent);
    resize();
    return () => {
      observer.disconnect();
      cancel.current?.();
      parent.style.removeProperty("--files-height");
    };
  }, []);
  useLayoutEffect(() => {
    ref.current?.parentElement?.style.setProperty("--files-height", value + "%");
  }, [value]);

  function commit(next: number) {
    setRatio(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {}
  }

  function start(event: ReactPointerEvent<HTMLDivElement>) {
    const handle: HTMLDivElement = event.currentTarget;
    const parent = handle.parentElement;
    if (!parent || !event.isPrimary || event.button !== 0 || cancel.current) return;
    event.preventDefault();
    const { pointerId, clientY: startY } = event;
    const height = parent.clientHeight;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let frame = 0;
    let next = value;
    const at = (y: number) => clamp(value + 100 * (y - startY) / height, min, max);
    function stop() {
      controller.abort();
      cancelAnimationFrame(frame);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      parent!.style.setProperty("--files-height", value + "%");
      delete parent!.dataset.dragging;
      cancel.current = null;
    }
    cancel.current = stop;
    handle.setPointerCapture(pointerId);
    parent.dataset.dragging = "";
    handle.addEventListener("pointermove", (move) => {
      if (move.pointerId !== pointerId) return;
      next = at(move.clientY);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        parent.style.setProperty("--files-height", next + "%");
      });
    }, options);
    handle.addEventListener("pointerup", (up) => {
      if (up.pointerId !== pointerId) return;
      stop();
      next = at(up.clientY);
      if (next !== value) commit(next);
    }, options);
    handle.addEventListener("lostpointercapture", stop, options);
    window.addEventListener("blur", stop, options);
    window.addEventListener("resize", stop, options);
  }
  return (
    <div
      ref={ref}
      role="separator"
      className="rs-divider"
      tabIndex={0}
      aria-label={msg("Resize Files and Git")}
      aria-orientation="horizontal"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onPointerDown={start}
      onDoubleClick={() => commit(defaultRatio)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 1 : 5;
        const next = event.key === "ArrowUp" ? value - step
          : event.key === "ArrowDown" ? value + step
          : event.key === "Home" ? min
          : event.key === "End" ? max
          : event.key === "Enter" ? defaultRatio : undefined;
        if (next === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        commit(clamp(next, min, max));
      }}
    />
  );
}
