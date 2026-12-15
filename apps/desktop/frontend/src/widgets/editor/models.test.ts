import { expect, it, vi } from "vitest";
import { modelPool } from "./models";
it("bounds recently viewed files without evicting open or reacquired documents", () => {
  vi.useFakeTimers();
  try {
    const pool = modelPool(() => ({ dispose: vi.fn() }), 2);
    const open = pool.acquire("active");
    const first = pool.acquire("first");
    const second = pool.acquire("second");
    first.release();
    second.release();
    vi.advanceTimersByTime(400);
    const reopened = pool.acquire("first");
    expect(reopened.model).toBe(first.model);
    for (let i = 0; i < 50; i++) pool.acquire("section-" + i).release();
    vi.advanceTimersByTime(400);
    expect(second.model.dispose).toHaveBeenCalledTimes(1);
    expect(reopened.model.dispose).not.toHaveBeenCalled();
    expect(open.model.dispose).not.toHaveBeenCalled();
    reopened.release();
    open.release();
    vi.advanceTimersByTime(60000);
    expect(second.model.dispose).toHaveBeenCalledTimes(1);
    expect(first.model.dispose).toHaveBeenCalledTimes(1);
    expect(open.model.dispose).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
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

it("evicts idle models by memory cost and keeps live handles intact", () => {
  vi.useFakeTimers();
  try {
    const pool = modelPool(key => ({ dispose: vi.fn(), size: Number(key) }), 24, m => m.size, 10);
    const open = pool.acquire("20");
    const a = pool.acquire("7");
    const b = pool.acquire("6");
    a.release();
    b.release();
    vi.advanceTimersByTime(301);
    expect(a.model.dispose).toHaveBeenCalledOnce();
    expect(b.model.dispose).not.toHaveBeenCalled();
    expect(open.model.dispose).not.toHaveBeenCalled();
    open.release();
    vi.advanceTimersByTime(301);
    expect(open.model.dispose).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
