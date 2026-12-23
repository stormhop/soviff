import { useEffect, useRef, useState } from "react";

const SPREAD_MS = 350;
const FADE_MS = 300;
const FRESH_TEXT = 400;
const LONG_TEXT = 8192;
const LONG_TEXT_STEP_MS = 48;

export type StreamArrival = { from: number; to: number; at: number };

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function wordEnd(text: string, position: number): number {
  const from = Math.floor(position);
  if (from >= text.length) return text.length;
  const next = text.slice(from).search(/\s/);
  if (next >= 0) return from + next;
  let start = from;
  while (start > 0 && !/\s/.test(text[start - 1])) start--;
  return start;
}

export function nextStreamCursor(text: string, shown: number, arrivals: readonly StreamArrival[], now: number): number {
  let position = arrivals[0]?.from ?? text.length;
  let settled = shown;
  for (const { from, to, at } of arrivals) {
    const part = Math.min(1, Math.max(0, (now - at) / SPREAD_MS));
    position += (to - from) * part;
    if (part === 1) settled = Math.max(settled, to);
  }
  return Math.max(settled, wordEnd(text, position));
}

export function useSmoothStream(text: string, streaming: boolean): string {
  const [, setTick] = useState(0);
  const stream = useRef({ text, shown: text.length, started: false, arrivals: [] as StreamArrival[], live: streaming });
  const lastPaint = useRef(0);
  const frame = useRef<number | null>(null);
  const state = stream.current;

  if (!state.started) {
    state.started = true;
    if (streaming && text.length <= FRESH_TEXT && !prefersReducedMotion()) {
      state.shown = 0;
      state.arrivals = [{ from: 0, to: text.length, at: performance.now() }];
    }
  }
  if (text !== state.text) {
    const kept = text.startsWith(state.text) ? state.text.length : state.shown;
    if (prefersReducedMotion() || !(streaming || state.live) || !text.startsWith(state.text.slice(0, kept))) {
      state.shown = text.length;
      state.arrivals = [];
    } else {
      const arrivals = kept === state.text.length ? state.arrivals : [];
      state.arrivals = [...arrivals, { from: kept, to: text.length, at: performance.now() }];
    }
    state.text = text;
  }
  state.live = streaming;

  useEffect(() => {
    if (frame.current !== null || stream.current.shown >= stream.current.text.length) return;

    const step = (time: number) => {
      frame.current = null;
      const current = stream.current;
      if (current.shown >= current.text.length) return;
      if (current.text.length <= LONG_TEXT || time - lastPaint.current >= LONG_TEXT_STEP_MS) {
        const now = performance.now();
        const next = nextStreamCursor(current.text, current.shown, current.arrivals, now);
        current.arrivals = current.arrivals.filter(({ at }) => now - at < SPREAD_MS);
        if (next !== current.shown) {
          lastPaint.current = time;
          current.shown = next;
          setTick((n) => n + 1);
        }
      }
      if (current.shown < current.text.length) frame.current = requestAnimationFrame(step);
    };

    frame.current = requestAnimationFrame(step);
  }, [text]);

  useEffect(() => {
    return () => {
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
        frame.current = null;
      }
    };
  }, []);

  return state.shown < text.length ? text.slice(0, state.shown) : text;
}

export function useFadeLength(text: string, active: boolean): number {
  const [, settle] = useState(0);
  const history = useRef({ text, samples: [{ at: -Infinity, length: active && text.length <= FRESH_TEXT ? 0 : text.length }] });
  const state = history.current;
  if (text !== state.text) {
    if (!text.startsWith(state.text)) state.samples = [{ at: -Infinity, length: text.length }];
    else state.samples.push({ at: performance.now(), length: text.length });
    state.text = text;
  }
  const settled = performance.now() - FADE_MS;
  while (state.samples.length > 1 && state.samples[1].at <= settled) state.samples.shift();
  const fading = text.length - state.samples[0].length;

  useEffect(() => {
    if (!fading) return;
    const timer = window.setTimeout(() => settle((n) => n + 1), FADE_MS + 20);
    return () => window.clearTimeout(timer);
  }, [text, fading]);

  return prefersReducedMotion() ? 0 : fading;
}
