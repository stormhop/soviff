import { expect, it, vi } from "vitest";
import { modelPool } from "./models";
it("reuses a model until the last reference has been closed for one minute", () => {
  vi.useFakeTimers();
  try {
    const create = vi.fn(() => ({ dispose: vi.fn() })),
      pool = modelPool(create);
    const left = pool.acquire("ws/file"),
      right = pool.acquire("ws/file");
    expect(left.model).toBe(right.model);
    left.release();
    vi.advanceTimersByTime(60000);
    expect(left.model.dispose).not.toHaveBeenCalled();
    right.release();
    vi.advanceTimersByTime(59999);
    const reopened = pool.acquire("ws/file");
    vi.advanceTimersByTime(1);
    expect(reopened.model).toBe(left.model);
    reopened.release();
    vi.advanceTimersByTime(60000);
    expect(left.model.dispose).toHaveBeenCalledTimes(1);
    expect(pool.acquire("ws/file").model).not.toBe(left.model);
  } finally {
    vi.useRealTimers();
  }
});
