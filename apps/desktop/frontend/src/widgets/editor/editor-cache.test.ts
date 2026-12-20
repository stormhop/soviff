import { afterEach, expect, it, vi } from "vitest";
import { editorCache } from "./editor-cache";

afterEach(() => {
  vi.useRealTimers();
});

it("reuses only the same editor host, bounds hidden editors and cancels eviction on return", () => {
  vi.useFakeTimers();
  const cache = editorCache();
  const nodes = Array.from({ length: 4 }, (_, i) => ({ isConnected: i !== 3 }) as HTMLElement);
  const editors = nodes.map(() => ({ dispose: vi.fn() }));
  nodes.forEach((node, i) => cache.release(node, editors[i]));
  expect(editors[0].dispose).toHaveBeenCalledOnce();
  expect(editors[3].dispose).toHaveBeenCalledOnce();
  expect(cache.take(nodes[0])).toBeUndefined();
  expect(cache.take(nodes[1])).toBe(editors[1]);
  vi.advanceTimersByTime(15000);
  expect(editors[1].dispose).not.toHaveBeenCalled();
  expect(editors[2].dispose).toHaveBeenCalledOnce();
  expect(cache.take(nodes[2])).toBeUndefined();
});
