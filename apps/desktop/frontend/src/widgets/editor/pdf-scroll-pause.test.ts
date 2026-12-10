// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pauseRenderingDuringFastScroll, SCROLL_SETTLE_MS } from "./pdf-scroll-pause";

function setup() {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientHeight", { value: 1000 });
  let time = 0;
  const highest = vi.fn((_view: unknown) => true);
  const render = vi.fn();
  const queue = { isHighestPriority: highest, renderHighestPriority: render };
  const onResume = vi.fn();
  const abort = new AbortController();
  const pause = pauseRenderingDuringFastScroll({
    container,
    queue,
    onResume,
    signal: abort.signal,
    now: () => time,
  });
  const scrollTo = (top: number, at: number) => {
    time = at;
    container.scrollTop = top;
    container.dispatchEvent(new Event("scroll"));
  };
  return { queue, highest, render, onResume, abort, pause, scrollTo };
}

describe("pauseRenderingDuringFastScroll", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps rendering while the reader scrolls slowly", () => {
    const { queue, render, pause, scrollTo } = setup();
    scrollTo(10, 16);
    scrollTo(20, 32);
    expect(pause.isPaused()).toBe(false);
    expect(queue.isHighestPriority({})).toBe(true);
    queue.renderHighestPriority();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("holds page rendering during a fling and resumes once scrolling settles", () => {
    const { queue, render, onResume, pause, scrollTo } = setup();
    scrollTo(400, 16);
    scrollTo(800, 32);
    expect(pause.isPaused()).toBe(true);
    expect(queue.isHighestPriority({})).toBe(false);
    queue.renderHighestPriority();
    expect(render).not.toHaveBeenCalled();

    vi.advanceTimersByTime(SCROLL_SETTLE_MS - 1);
    expect(onResume).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(pause.isPaused()).toBe(false);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(queue.isHighestPriority({})).toBe(true);
  });

  it("extends the pause while the fling continues", () => {
    const { onResume, scrollTo } = setup();
    scrollTo(400, 16);
    vi.advanceTimersByTime(100);
    scrollTo(4000, 116);
    vi.advanceTimersByTime(100);
    expect(onResume).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SCROLL_SETTLE_MS);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("restores the queue and stops listening when disposed", () => {
    const { queue, highest, onResume, abort, scrollTo } = setup();
    scrollTo(800, 16);
    abort.abort();
    vi.runAllTimers();
    expect(onResume).not.toHaveBeenCalled();
    expect(queue.isHighestPriority).toBe(highest);
    scrollTo(5000, 32);
    expect(queue.isHighestPriority({})).toBe(true);
  });
});
