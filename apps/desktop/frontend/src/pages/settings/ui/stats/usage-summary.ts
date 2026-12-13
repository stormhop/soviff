import { msg } from "../../../../shared/i18n/use-translate";
import { currentLanguage } from "../../../../shared/i18n/language";
import type { Cost, Stats } from "../../../../shared/api/usage-stats";

export const compact = (value: number) =>
  value.toLocaleString(currentLanguage(), {
    notation: "compact",
    maximumFractionDigits: 2,
  });
const money = (value: number) =>
  value.toLocaleString(currentLanguage(), {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2,
  });
export const providerColors: Record<string, string> = {
  codex: "var(--primary)",
  claude: "var(--provider-claude)",
  antigravity: "var(--provider-antigravity)",
};
export function providerName(id: string) {
  const name = { codex: "Codex", claude: "Claude", antigravity: "Antigravity" }[
    id
  ];
  if (name) return name;
  return /^acp-[a-f0-9-]{16,}$/i.test(id)
    ? "ACP · " + id.slice(4, 10)
    : id || msg("Unknown");
}
export const estimate = (row: Cost) =>
  row.reportedTurns + row.inferredTurns
    ? money(row.reported + row.inferred)
    : msg("n/a");
export function sources(row: Cost) {
  if (row.turns > 0 && row.reportedTurns === row.turns) return msg("Provider-reported");
  if (row.turns > 0 && row.inferredTurns === row.turns) return msg("Estimated from pricing");
  const values: string[] = [];
  if (row.reportedTurns)
    values.push(money(row.reported) + msg(" provider-reported"));
  if (row.inferredTurns)
    values.push(money(row.inferred) + msg(" inferred pricing"));
  const unknown = row.turns - row.reportedTurns - row.inferredTurns;
  if (unknown)
    values.push(
      msg("{{count}} unpriced turns", {
        count: unknown,
        defaultValue_one: "{{count}} unpriced turn",
      }),
    );
  return values.join(" · ");
}
export function summarize(data: Stats, days: number) {
  const totals = {
    tokens: 0,
    turns: 0,
    reported: 0,
    inferred: 0,
    reportedTurns: 0,
    inferredTurns: 0,
  };
  const models = new Map<string, number>(),
    projects = new Map<string, number>();
  const providers = new Set<string>();
  const modelProviders = new Map<string, string>();
  const series = Array.from({ length: days }, (_, index) => {
    const date = new Date(
      Date.parse(data.start + "T00:00:00Z") + index * 86400000,
    );
    return {
      day: date.toISOString().slice(0, 10),
      counts: new Map<string, number>(),
      total: 0,
    };
  });
  const dates = new Map(series.map((point) => [point.day, point]));
  for (const row of data.daily) {
    for (const key of Object.keys(totals) as (keyof typeof totals)[])
      totals[key] += row[key];
    const model = row.model || msg("Unknown model"),
      project = row.project || msg("Unknown project");
    modelProviders.set(
      model,
      modelProviders.has(model) && modelProviders.get(model) !== row.provider
        ? ""
        : row.provider,
    );
    models.set(model, (models.get(model) || 0) + row.tokens);
    projects.set(project, (projects.get(project) || 0) + row.tokens);
    providers.add(row.provider);
    const point = dates.get(row.day);
    if (point) {
      point.counts.set(
        row.provider,
        (point.counts.get(row.provider) || 0) + row.tokens,
      );
      point.total += row.tokens;
    }
  }
  return {
    totals,
    models,
    modelProviders,
    projects,
    series,
    providers: [...providers].sort(),
  };
}
