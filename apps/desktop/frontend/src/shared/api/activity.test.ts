// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { refreshActivity } from "./activity";
import { queryClient } from "./query-client";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function dashboardRefreshes() {
  const spy = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
  return () => spy.mock.calls.filter(([filter]) => filter?.queryKey?.[0] === "dashboard").length;
}

it("refreshes the agent list once per second while tools run", () => {
  const count = dashboardRefreshes();
  for (let i = 0; i < 100; i++) {
    refreshActivity(i % 2 ? "item.completed" : "item.started");
    vi.advanceTimersByTime(20);
  }
  vi.advanceTimersByTime(1000);
  expect(count()).toBeGreaterThanOrEqual(2);
  expect(count()).toBeLessThanOrEqual(3);
});

it("shows status changes without waiting for the tool timer", () => {
  const count = dashboardRefreshes();
  refreshActivity("item.started");
  refreshActivity("thread.status");
  vi.advanceTimersByTime(50);
  expect(count()).toBe(1);
});
