import { expect, it } from "vitest";
import type { Stats, UsageTotals } from "../../../../shared/api/usage-stats";
import { axis, linePath } from "./chart-geometry";
import { costLabel, percent, providerName, sortRows, summarize, tokensOf } from "./usage-summary";

const totals = (values: Partial<UsageTotals>): UsageTotals => ({
  input: 0, cached: 0, output: 0, turns: 1, unpriced: 0, cost: 0, inputCost: 0, cachedCost: 0, outputCost: 0, savings: 0, ...values,
});

const stats: Stats = {
  periods: ["2026-03-07", "2026-03-08", "2026-03-09"],
  chats: 2,
  providerChats: { codex: 1, claude: 1 },
  pricesUpdating: false,
  sessions: [{ id: "a", title: "", workspace: "Notes", provider: "codex", models: ["gpt-a", "gpt-b"], ...totals({ cost: 1 }) }],
  buckets: [
    { period: "2026-03-08", provider: "codex", model: "gpt-a", project: "Notes", ...totals({ input: 10, cached: 80, output: 10, cost: 1 }) },
    { period: "2026-03-09", provider: "codex", model: "gpt-a", project: "Shop", ...totals({ input: 5, cost: 0.5 }) },
    { period: "2026-03-08", provider: "claude", model: "opus", project: "Notes", ...totals({ input: 900, unpriced: 1 }) },
  ],
};

it("keeps historical ACP agents distinct without showing UUIDs", () => {
  expect(providerName("acp-35c766f7-b145-481c-8d62-40e21015c18a")).toBe("ACP · 35c766");
  expect(providerName("acp-local")).toBe("acp-local");
  expect(providerName("codex")).toBe("Codex");
});

it("groups usage by day, model and project", () => {
  const summary = summarize(stats);
  expect(summary.series.map((entry) => tokensOf(entry.totals))).toEqual([0, 1000, 5]);
  expect(summary.periods.map((row) => row.label)).toEqual(["Mar 9", "Mar 8"]);
  expect(sortRows(summary.models, "cost").map((row) => [row.label, costLabel(row.totals)])).toEqual([["gpt-a", "$1.50"], ["opus", "Unpriced"]]);
  expect(sortRows(summary.models, "tokens").map((row) => row.label)).toEqual(["opus", "gpt-a"]);
  expect(summary.projects.map((row) => [row.label, tokensOf(row.totals)])).toEqual([["Notes", 1000], ["Shop", 5]]);
  expect(summary.chats[0]).toMatchObject({ label: "Untitled chat", detail: "Notes · gpt-a, gpt-b" });
  expect(costLabel(totals({}))).toBe("$0.00");
  expect(percent(0.034)).toBe("3.4%");
});

it("draws the chart on round ticks and never below zero", () => {
  expect(axis(1738, 0.01)).toEqual({ max: 2000, ticks: [0, 500, 1000, 1500, 2000] });
  expect(axis(0.02, 0.01).ticks).toEqual([0, 0.01, 0.02]);
  expect(axis(0, 1)).toEqual({ max: 0, ticks: [0] });
  const path = linePath([{ x: 0, y: 260 }, { x: 10, y: 260 }, { x: 20, y: 8 }, { x: 30, y: 100 }]);
  const heights = [...path.matchAll(/,([\d.-]+)/g)].map((match) => Number(match[1]));
  expect(Math.max(...heights)).toBeLessThanOrEqual(260);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(8);
});
