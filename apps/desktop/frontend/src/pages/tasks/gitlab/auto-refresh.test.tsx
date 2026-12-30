// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePipelineHistory } from "./use-pipeline-history";

const api = vi.hoisted(() => vi.fn());
vi.mock("../../../shared/api/client", async (load) => ({ ...(await load<object>()), api }));
beforeEach(() => {
  vi.useFakeTimers();
  api.mockResolvedValue({ pipelines: [{ id: 1, sha: "a", ref: "x", status: "running" }], hasMore: false });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  api.mockReset();
  vi.useRealTimers();
});

function open(provider: string) {
  const client = new QueryClient();
  const request = { provider, account: { siteId: "a" }, name: "team/app", offset: 4, projectId: "", spaceId: "" };
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => usePipelineHistory(request, true), { wrapper }).result;
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it("does not poll GitHub runs until the user turns it on, and remembers the choice", async () => {
  const history = open("GitHub");
  await wait(120_000);
  expect(history.current.auto).toBe(false);
  expect(api).toHaveBeenCalledTimes(1);
  act(() => history.current.setAuto(true));
  await wait(31_000);
  expect(api).toHaveBeenCalledTimes(3);
  cleanup();
  expect(open("GitHub").current.auto).toBe(true);
});

it("always polls GitLab pipelines", async () => {
  const history = open("GitLab");
  await wait(31_000);
  expect(history.current.auto).toBe(true);
  expect(api).toHaveBeenCalledTimes(3);
});
