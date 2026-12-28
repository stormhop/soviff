import { msg } from "../../../../shared/i18n/use-translate";
import { currentLanguage } from "../../../../shared/i18n/language";
import type { Stats, UsageTotals } from "../../../../shared/api/usage-stats";

export type Metric = "cost" | "tokens";
export type UsageRow = { key: string; label: string; provider?: string; detail?: string; totals: UsageTotals };

export const compact = (value: number) =>
  value.toLocaleString(currentLanguage(), { notation: "compact", maximumFractionDigits: 2 });

export const money = (value: number) =>
  value.toLocaleString(currentLanguage(), {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2,
  });

export const compactMoney = (value: number) =>
  value < 1000
    ? money(value)
    : value.toLocaleString(currentLanguage(), {
        style: "currency",
        currency: "USD",
        currencyDisplay: "narrowSymbol",
        notation: "compact",
        maximumFractionDigits: 1,
      });

export const percent = (value: number) =>
  value.toLocaleString(currentLanguage(), { style: "percent", maximumFractionDigits: value > 0 && value < 0.1 ? 1 : 0 });

export const tokensOf = (totals: UsageTotals) => totals.input + totals.cached + totals.output;
export const valueOf = (totals: UsageTotals, metric: Metric) => metric === "cost" ? totals.cost : tokensOf(totals);
export const isUnpriced = (totals: UsageTotals) => totals.unpriced > 0 && totals.cost === 0;
export const costLabel = (totals: UsageTotals) => isUnpriced(totals) ? msg("Unpriced") : money(totals.cost);

export function providerName(id: string) {
  const name = { codex: "Codex", claude: "Claude", antigravity: "Antigravity" }[id];
  if (name) return name;
  return /^acp-[a-f0-9-]{16,}$/i.test(id) ? "ACP · " + id.slice(4, 10) : id || msg("Unknown");
}

export function periodLabel(period: string) {
  return period.includes("T")
    ? new Date(period).toLocaleTimeString(currentLanguage(), { hour: "2-digit", minute: "2-digit" })
    : new Date(period + "T00:00:00Z").toLocaleDateString(currentLanguage(), { month: "short", day: "numeric", timeZone: "UTC" });
}

const emptyTotals = (): UsageTotals => ({
  input: 0, cached: 0, output: 0, turns: 0, unpriced: 0, cost: 0, inputCost: 0, cachedCost: 0, outputCost: 0, savings: 0,
});

function add(target: UsageTotals, row: UsageTotals) {
  for (const key of Object.keys(target) as (keyof UsageTotals)[]) target[key] += row[key];
}

export function sortRows(rows: UsageRow[], metric: Metric) {
  const other = metric === "cost" ? "tokens" : "cost";
  return [...rows].sort((a, b) =>
    valueOf(b.totals, metric) - valueOf(a.totals, metric) ||
    valueOf(b.totals, other) - valueOf(a.totals, other) ||
    a.label.localeCompare(b.label));
}

export function summarize(data: Stats) {
  const totals = emptyTotals();
  const providers = new Map<string, UsageTotals>();
  const models = new Map<string, UsageRow>();
  const projects = new Map<string, UsageRow>();
  const series = data.periods.map((period) => ({ period, totals: emptyTotals(), providers: new Map<string, UsageTotals>() }));
  const byPeriod = new Map(series.map((entry) => [entry.period, entry]));
  const group = (map: Map<string, UsageTotals>, key: string, row: UsageTotals) => {
    const current = map.get(key) ?? emptyTotals();
    add(current, row);
    map.set(key, current);
  };
  const collect = (map: Map<string, UsageRow>, row: Omit<UsageRow, "totals">, values: UsageTotals) => {
    const current = map.get(row.key) ?? { ...row, totals: emptyTotals() };
    add(current.totals, values);
    map.set(row.key, current);
  };
  for (const row of data.buckets) {
    add(totals, row);
    group(providers, row.provider, row);
    collect(models, { key: row.provider + ":" + row.model, label: row.model || msg("Unknown model"), provider: row.provider }, row);
    collect(projects, { key: row.project, label: row.project || msg("Unknown project") }, row);
    const entry = byPeriod.get(row.period);
    if (!entry) continue;
    add(entry.totals, row);
    group(entry.providers, row.provider, row);
  }
  return {
    totals,
    series,
    providers: [...providers].map(([id, values]) => ({ id, totals: values, chats: data.providerChats[id] ?? 0 })),
    models: [...models.values()],
    projects: [...projects.values()],
    periods: series.filter((entry) => entry.totals.turns > 0 || tokensOf(entry.totals) > 0).reverse()
      .map((entry): UsageRow => ({ key: entry.period, label: periodLabel(entry.period), totals: entry.totals })),
    chats: data.sessions.map((session): UsageRow => ({
      key: session.id,
      label: session.title || msg("Untitled chat"),
      provider: session.provider,
      detail: [session.workspace, session.models.join(", ")].filter(Boolean).join(" · "),
      totals: session,
    })),
  };
}

export type Summary = ReturnType<typeof summarize>;
