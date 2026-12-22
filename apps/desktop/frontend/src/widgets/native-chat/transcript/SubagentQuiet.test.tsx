// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SubagentQuiet } from "./SubagentQuiet";

const start = Date.parse("2026-12-01T10:00:00Z");
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(start);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("appears after five silent minutes and clears on new activity", () => {
  act(() => root.render(<SubagentQuiet since="2026-12-01T10:00:00Z" />));
  act(() => { vi.advanceTimersByTime(4 * 60_000); });
  expect(host.textContent).toBe("");
  act(() => { vi.advanceTimersByTime(2 * 60_000); });
  expect(host.textContent).toBe("No activity for 6 min");
  act(() => root.render(<SubagentQuiet since="2026-12-01T10:06:00Z" />));
  expect(host.textContent).toBe("");
});

it("stays hidden when the provider reports no activity time", () => {
  act(() => root.render(<SubagentQuiet />));
  act(() => { vi.advanceTimersByTime(60 * 60_000); });
  expect(host.textContent).toBe("");
});
