import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { WebGLPool, type WebGLAddonLike } from "./webgl-pool";
import {
  beginTerminalResizeHold,
  captureScrollAnchor,
  endTerminalResizeHold,
  isTerminalResizeHeld,
  onTerminalResizeHoldEnd,
  restoreScrollAnchor,
  safeFit,
} from "./resize";

function fakeTerm(overrides: Partial<{
  cols: number;
  rows: number;
  viewportY: number;
  baseY: number;
  cursorY: number;
  type: "normal" | "alternate";
}> = {}) {
  let scrollToBottomCalls = 0;
  let scrollToLineArg: number | null = null;
  let markerDisposed = false;
  const marker = {
    line: overrides.viewportY ?? 10,
    get isDisposed() {
      return markerDisposed;
    },
    dispose() {
      markerDisposed = true;
    },
  };
  const term = {
    cols: overrides.cols ?? 80,
    rows: overrides.rows ?? 24,
    loadAddon: vi.fn(),
    clearTextureAtlas: vi.fn(),
    registerMarker: vi.fn(() => marker),
    scrollToBottom: vi.fn(() => {
      scrollToBottomCalls += 1;
    }),
    scrollToLine: vi.fn((line: number) => {
      scrollToLineArg = line;
    }),
    buffer: {
      active: {
        type: overrides.type ?? "normal",
        viewportY: overrides.viewportY ?? 0,
        baseY: overrides.baseY ?? 0,
        cursorY: overrides.cursorY ?? 0,
      },
    },
  };
  return {
    term: term as unknown as Terminal,
    marker,
    get scrollToBottomCalls() {
      return scrollToBottomCalls;
    },
    get scrollToLineArg() {
      return scrollToLineArg;
    },
  };
}

describe("WebGLPool", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("evicts least-recently-used hidden slot before visible ones and releases hidden slots after timeout", () => {
    const pool = new WebGLPool(2, 1000);
    const disposed: string[] = [];
    const makeAddon = (id: string): WebGLAddonLike => ({
      dispose: () => disposed.push(id),
      onContextLoss: () => {},
    });

    const t1 = fakeTerm().term;
    const t2 = fakeTerm().term;
    const t3 = fakeTerm().term;

    expect(pool.acquire({ id: "p1", term: t1, createAddon: () => makeAddon("p1") })).toBe(true);
    expect(pool.acquire({ id: "p2", term: t2, createAddon: () => makeAddon("p2") })).toBe(true);
    pool.markHidden("p1");

    // Acquiring p3 evicts hidden p1 instead of visible p2.
    expect(pool.acquire({ id: "p3", term: t3, createAddon: () => makeAddon("p3") })).toBe(true);
    expect(pool.has("p1")).toBe(false);
    expect(pool.has("p2")).toBe(true);
    expect(pool.has("p3")).toBe(true);
    expect(disposed).toEqual(["p1"]);

    // Marking p2 hidden releases it after hiddenReleaseMs.
    pool.markHidden("p2");
    vi.advanceTimersByTime(999);
    expect(pool.has("p2")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(pool.has("p2")).toBe(false);
    expect(disposed).toEqual(["p1", "p2"]);
  });

  it("trips circuit breaker after 3 context losses within 60s", () => {
    const pool = new WebGLPool(4, 1000);
    const t = fakeTerm().term;
    let triggerLoss = () => {};
    const createAddon = (): WebGLAddonLike => ({
      dispose: () => {},
      onContextLoss: (cb) => {
        triggerLoss = cb;
      },
    });

    for (let i = 0; i < 3; i++) {
      expect(pool.acquire({ id: "p1", term: t, createAddon })).toBe(true);
      triggerLoss();
    }
    expect(pool.isDisabledByContextLoss("p1")).toBe(true);
    expect(pool.acquire({ id: "p1", term: t, createAddon })).toBe(false);
  });
});

describe("terminal resize guard, hold, and scroll anchor", () => {
  it("blocks tiny containers and tiny cell dimensions in safeFit", () => {
    const { term } = fakeTerm({ cols: 80, rows: 24 });
    const fit = {
      proposeDimensions: vi.fn(() => ({ cols: 100, rows: 30 })),
      fit: vi.fn(() => {
        (term as unknown as { cols: number; rows: number }).cols = 100;
        (term as unknown as { cols: number; rows: number }).rows = 30;
      }),
    } as unknown as FitAddon;

    const tinyEl = { clientWidth: 20, clientHeight: 10 } as HTMLElement;
    expect(safeFit(tinyEl, term, fit)).toBeNull();
    expect(fit.fit).not.toHaveBeenCalled();

    const normalEl = { clientWidth: 600, clientHeight: 400 } as HTMLElement;
    (fit.proposeDimensions as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      cols: 4,
      rows: 2,
    });
    expect(safeFit(normalEl, term, fit)).toBeNull();
    expect(fit.fit).not.toHaveBeenCalled();

    expect(safeFit(normalEl, term, fit)).toEqual({ cols: 100, rows: 30 });
    expect(fit.fit).toHaveBeenCalledTimes(1);
  });

  it("notifies listeners only when nested resize holds fully release", () => {
    const flushed = vi.fn();
    const stop = onTerminalResizeHoldEnd(flushed);
    beginTerminalResizeHold();
    beginTerminalResizeHold();
    expect(isTerminalResizeHeld()).toBe(true);
    endTerminalResizeHold();
    expect(isTerminalResizeHeld()).toBe(true);
    expect(flushed).not.toHaveBeenCalled();
    endTerminalResizeHold();
    expect(isTerminalResizeHeld()).toBe(false);
    expect(flushed).toHaveBeenCalledTimes(1);
    stop();
  });

  it("preserves scroll position via marker when scrolled up and pins to bottom when at bottom", () => {
    const bottom = fakeTerm({ viewportY: 100, baseY: 100 });
    const a1 = captureScrollAnchor(bottom.term);
    restoreScrollAnchor(bottom.term, a1);
    expect(bottom.scrollToBottomCalls).toBe(1);

    const scrolledUp = fakeTerm({ viewportY: 42, baseY: 120, cursorY: 5 });
    const a2 = captureScrollAnchor(scrolledUp.term);
    scrolledUp.marker.line = 47; // simulate reflow shifting line
    restoreScrollAnchor(scrolledUp.term, a2);
    expect(scrolledUp.scrollToLineArg).toBe(47);
    expect(scrolledUp.marker.isDisposed).toBe(true);
  });
});
