import { useEffect, useRef, useState } from "react";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function nextStreamCursor(current: number, target: number): number {
  if (current >= target) return target;
  const remaining = target - current;
  const step = Math.max(2, Math.ceil(remaining * 0.28));
  return Math.min(target, current + step);
}

export function useSmoothStream(text: string, streaming: boolean): string {
  const reduced = prefersReducedMotion();
  const active = streaming && !reduced;
  const [, setTick] = useState(0);
  const targetRef = useRef(text);
  const cursorRef = useRef(text.length);
  const lastPaint = useRef(0);
  const rafRef = useRef<number | null>(null);

  if (!active) {
    cursorRef.current = text.length;
  } else if (
    text.length < cursorRef.current ||
    !text.startsWith(targetRef.current.slice(0, cursorRef.current))
  ) {
    cursorRef.current = text.length;
  }
  targetRef.current = text;

  useEffect(() => {
    if (!active || rafRef.current !== null || cursorRef.current >= targetRef.current.length) {
      return;
    }

    const step = (time: number) => {
      rafRef.current = null;
      const targetLen = targetRef.current.length;
      const long = targetLen > 8192;
      if (long && lastPaint.current && time - lastPaint.current < 48) {
        rafRef.current = requestAnimationFrame(step);
        return;
      }
      lastPaint.current = time;
      const next = long ? targetLen : nextStreamCursor(cursorRef.current, targetLen);
      cursorRef.current = next;
      setTick((n) => n + 1);
      if (next < targetLen) {
        rafRef.current = requestAnimationFrame(step);
      }
    };

    rafRef.current = requestAnimationFrame(step);
  }, [text, active]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [active]);

  if (!active) return text;
  const clamped = Math.min(cursorRef.current, text.length);
  return clamped < text.length ? text.slice(0, clamped) : text;
}
