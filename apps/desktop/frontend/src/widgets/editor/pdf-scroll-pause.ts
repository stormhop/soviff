export const FAST_SCROLL_VIEWPORTS_PER_SECOND = 2;
export const SCROLL_SETTLE_MS = 140;

export type PausableRenderingQueue = {
  isHighestPriority(view: unknown): boolean;
  renderHighestPriority(currentlyVisiblePages?: unknown): void;
};

export function pauseRenderingDuringFastScroll({
  container,
  queue,
  onResume,
  signal,
  now = () => performance.now(),
}: {
  container: HTMLElement;
  queue: PausableRenderingQueue;
  onResume: () => void;
  signal: AbortSignal;
  now?: () => number;
}): { isPaused: () => boolean } {
  const isHighestPriority = queue.isHighestPriority;
  const renderHighestPriority = queue.renderHighestPriority;
  let paused = false;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let lastTop = container.scrollTop;
  let lastTime = now();

  queue.isHighestPriority = (view) => !paused && isHighestPriority.call(queue, view);
  queue.renderHighestPriority = (pages) => {
    if (!paused) renderHighestPriority.call(queue, pages);
  };

  const resume = () => {
    settleTimer = null;
    if (!paused) return;
    paused = false;
    if (!signal.aborted) onResume();
  };

  container.addEventListener(
    "scroll",
    () => {
      const top = container.scrollTop;
      const time = now();
      const elapsed = time - lastTime;
      const distance = Math.abs(top - lastTop);
      lastTop = top;
      lastTime = time;
      const threshold = (Math.max(container.clientHeight, 1) * FAST_SCROLL_VIEWPORTS_PER_SECOND) / 1000;
      if (elapsed <= 0 || distance / elapsed < threshold) return;
      paused = true;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(resume, SCROLL_SETTLE_MS);
    },
    { passive: true, signal },
  );

  signal.addEventListener("abort", () => {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = null;
    paused = false;
    queue.isHighestPriority = isHighestPriority;
    queue.renderHighestPriority = renderHighestPriority;
  });

  return { isPaused: () => paused };
}
