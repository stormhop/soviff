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

const usage = { input: 1000, cached: 9000, output: 500, turns: 2, unpriced: 0, cost: 12.5, inputCost: 5, cachedCost: 2.5, outputCost: 5, savings: 0 };
const stats = (chats: number) => ({
  periods: ["2026-12-01", "2026-12-02"],
  chats,
  providerChats: { codex: chats },
  pricesUpdating: false,
  buckets: [{ period: "2026-12-02", provider: "codex", model: "gpt-6.3-astra", project: "Atlas", ...usage }],
  sessions: [{ id: "chat", title: "Review navigation", workspace: "Atlas", provider: "codex", models: ["gpt-6.3-astra"], ...usage }],
});

const pane = () => render(
  <QueryClientProvider client={queryClient}>
    <TooltipProvider><UsageStatsPane /></TooltipProvider>
  </QueryClientProvider>,
);

it("keeps the previous numbers and period until the next period loads", async () => {
  const finish: Record<number, (value: unknown) => void> = {};
  vi.mocked(api).mockImplementation((route, body) => route === "stats/read"
    ? new Promise((resolve) => { finish[(body as { days: number }).days] = resolve; })
    : Promise.resolve([]));
  pane();
  expect(screen.getByRole("status", { name: "Loading usage…" })).toBeTruthy();
  await act(async () => finish[30](stats(41)));
  expect(await screen.findAllByText("41 chats")).not.toHaveLength(0);

  fireEvent.click(screen.getByText("7 d"));
  await act(async () => {});
  expect(api).toHaveBeenCalledWith("stats/read", { days: 7, provider: "" }, expect.anything());
  expect(screen.queryByRole("status", { name: "Loading usage…" })).toBeNull();
  expect(screen.getAllByText("41 chats")).not.toHaveLength(0);
  expect(screen.getByText("All providers · Last 30 days")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Save summary as PNG" }) as HTMLButtonElement).disabled).toBe(true);

  await act(async () => finish[7](stats(7)));
  expect(await screen.findByText("All providers · Last 7 days")).toBeTruthy();
  expect(screen.queryByText("41 chats")).toBeNull();
});

it("switches between cost and tokens and opens a chat from the breakdown", async () => {
  vi.mocked(api).mockImplementation((route) => Promise.resolve(route === "stats/read" ? stats(3) : []));
  pane();
  expect(await screen.findByRole("heading", { name: "Daily cost" })).toBeTruthy();
  expect(screen.getByRole("row", { name: /gpt-6\.3-astra \$12\.50 100% 10\.5K/ })).toBeTruthy();

  fireEvent.click(screen.getByRole("radio", { name: "Tokens" }));
  expect(screen.getByRole("heading", { name: "Daily tokens" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Tokens by type" })).toBeTruthy();

  fireEvent.click(screen.getByRole("radio", { name: "Chat" }));
  fireEvent.click(screen.getByRole("button", { name: "Review navigation" }));
  expect(window.location.hash).toContain("chat");
});
