import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createRepoRefresher, type RepoChange } from "./repo-refresh";

const change = (patch: Partial<RepoChange> = {}): RepoChange => ({
  repo: "/repo",
  headChanged: false,
  gitStateChanged: false,
  ...patch,
});

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("keeps refreshing while changes never pause", async () => {
  const refresh = vi.fn(async () => {});
  const refresher = createRepoRefresher(refresh);
  for (let i = 0; i < 24; i++) {
    refresher.schedule(change());
    await vi.advanceTimersByTimeAsync(500);
  }
  expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(5);
  await vi.advanceTimersByTimeAsync(2000);
  const settled = refresh.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(refresh).toHaveBeenCalledTimes(settled);
});

test("a later file change keeps the earlier commit flag", async () => {
  const refresh = vi.fn(async () => {});
  const refresher = createRepoRefresher(refresh);
  refresher.schedule(change({ headChanged: true, gitStateChanged: true }));
  refresher.schedule(change());
  await vi.advanceTimersByTimeAsync(1000);
  expect(refresh).toHaveBeenCalledExactlyOnceWith(change({ headChanged: true, gitStateChanged: true }));
});

test("waits for a slow refresh and then picks up what changed meanwhile", async () => {
  let finish = () => {};
  const refresh = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  const refresher = createRepoRefresher(refresh);
  refresher.schedule(change());
  await vi.advanceTimersByTimeAsync(1000);
  refresher.schedule(change({ gitStateChanged: true }));
  await vi.advanceTimersByTimeAsync(3000);
  expect(refresh).toHaveBeenCalledTimes(1);
  finish();
  await vi.advanceTimersByTimeAsync(6000);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenLastCalledWith(change({ gitStateChanged: true }));
});

test("repositories refresh independently and stop after dispose", async () => {
  const refresh = vi.fn(async () => {});
  const refresher = createRepoRefresher(refresh);
  refresher.schedule(change({ repo: "/a" }));
  refresher.schedule(change({ repo: "/b" }));
  await vi.advanceTimersByTimeAsync(1000);
  expect(refresh).toHaveBeenCalledTimes(2);
  refresher.schedule(change({ repo: "/a" }));
  refresher.dispose();
  await vi.advanceTimersByTimeAsync(5000);
  expect(refresh).toHaveBeenCalledTimes(2);
});
