// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../../../shared/api/client";
import { queryClient } from "../../../../shared/api/query-client";
import { TooltipProvider } from "../../../../shared/ui/tooltip";
import { UsageStatsPane } from "./UsageStatsPane";

vi.mock("../../../../shared/api/client", () => ({ api: vi.fn() }));

afterEach(() => {
  cleanup();
  queryClient.clear();
});

const stats = (chats: number) => ({ start: "2026-12-01", chats, daily: [], sessions: [] });

it("keeps the previous numbers and period until the next period loads", async () => {
  const finish: Record<number, (value: unknown) => void> = {};
  vi.mocked(api).mockImplementation((route, body) => route === "stats/read"
    ? new Promise((resolve) => { finish[(body as { days: number }).days] = resolve; })
    : Promise.resolve([]));
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider><UsageStatsPane /></TooltipProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByRole("status", { name: "Loading usage…" })).toBeTruthy();
  await act(async () => finish[30](stats(41)));
  expect(await screen.findByText("41")).toBeTruthy();

  fireEvent.click(screen.getByText("7 d"));
  await act(async () => {});
  expect(api).toHaveBeenCalledWith("stats/read", { days: 7, provider: "" }, expect.anything());
  expect(screen.queryByRole("status", { name: "Loading usage…" })).toBeNull();
  expect(screen.getByText("41")).toBeTruthy();
  expect(screen.getByText("All providers · Last 30 days")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Save summary as PNG" }) as HTMLButtonElement).disabled).toBe(true);

  await act(async () => finish[7](stats(7)));
  expect(await screen.findByText("All providers · Last 7 days")).toBeTruthy();
  expect(screen.queryByText("41")).toBeNull();
});
