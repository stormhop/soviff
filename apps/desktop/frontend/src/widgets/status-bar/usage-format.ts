import type { UsageWindow } from "../../shared/api/provider-usage";
import { currentLanguage } from "../../shared/i18n/language";
import { t } from "../../shared/i18n/use-translate";

const quotaLabels = new Map([
  ["gemini models", "Gemini Models"],
  ["claude and gpt models", "Claude and GPT models"],
  ["claude/gpt", "Claude/GPT"],
  ["five hour", "Quota 5h"],
  ["five hour limit", "Quota 5h"],
  ["5 hours", "Quota 5h"],
  ["5h", "Quota 5h"],
  ["weekly limit", "Quota Weekly"],
  ["weekly", "Quota Weekly"],
  ["monthly limit", "Quota Monthly"],
  ["monthly", "Quota Monthly"],
  ["daily limit", "Quota 1d"],
]);

export function localizeQuotaLabel(value: string) {
  return value.split(" · ").map(part => {
    const key = quotaLabels.get(part.trim().toLowerCase());
    return key ? t(key, part) : part;
  }).join(" · ");
}

export function quotaPeriodLabel(window: UsageWindow, compact = false) {
  const period = quotaPeriod(window, compact);
  const key = compact ? "Short quota " : "Quota ";
  return t(key + period, localizeQuotaLabel(period));
}

export function resetTime(timestamp: number, now: number, localized = false) {
  if (!timestamp) return "";
  const ms = timestamp * 1000 - now;
  if (ms <= 0) return "now";
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const format = (value: number, unit: "day" | "hour" | "minute", suffix: string) =>
    localized && currentLanguage() === "ru"
      ? new Intl.NumberFormat("ru", { style: "unit", unit, unitDisplay: "short" }).format(value)
      : value + suffix;
  if (!hours) return format(minutes, "minute", "m");
  if (hours < 24) {
    const rest = minutes % 60;
    return format(hours, "hour", "h") + (rest ? " " + format(rest, "minute", "m") : "");
  }
  const rest = hours % 24;
  return format(Math.floor(hours / 24), "day", "d") + (rest ? " " + format(rest, "hour", "h") : "");
}

export function quotaPercent(w: UsageWindow, remaining: boolean) {
  return Math.round(remaining ? 100 - w.usedPercent : w.usedPercent);
}

export function availableWindows(windows: UsageWindow[] | null, now: number) {
  return (windows ?? []).filter((w) =>
    Number.isFinite(w.usedPercent) && w.usedPercent >= 0 && w.usedPercent <= 100 &&
    (!w.resetsAt || w.resetsAt * 1000 > now),
  ).sort(shortestFirst);
}

export function mostLimitedWindow(windows: UsageWindow[]) {
  return windows.reduce((a, b) => a.usedPercent >= b.usedPercent ? a : b);
}

export function headerQuotas<T extends { id: string; used: number; choice?: UsageWindow }>(
  rows: T[],
  active?: string,
  selected: string[] = [],
) {
  if (selected.length) {
    const visible = selected.flatMap((id) => rows.filter((row) => row.id === id)).slice(0, 3);
    return { primary: visible[0], visible };
  }
  const ranked = [...rows].sort((a, b) =>
    Number(b.id === active) - Number(a.id === active) ||
    Number(!!b.choice) - Number(!!a.choice) ||
    b.used - a.used,
  );
  const top = ranked.slice(0, 3);
  return { primary: top[0], visible: rows.filter((row) => top.includes(row)) };
}

export function quotaKey(w: UsageWindow) {
  return JSON.stringify([w.group, w.windowName ?? w.label, w.windowDurationMins]);
}

export function quotaGroups(windows: UsageWindow[]) {
  const groups = new Map<string, UsageWindow[]>();
  for (const w of windows) {
    const group =
      w.group ??
      (w.windowName !== undefined ? "" : w.label?.split(" · ")[0]) ??
      "";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(w);
  }
  const shortName = (name: string) =>
    name
      .replace(/\s+models$/i, "")
      .replace(/\s+and\s+/gi, "/")
      .trim() || name;
  const counts = new Map<string, number>();
  for (const group of groups.keys()) {
    const short = shortName(group);
    counts.set(short, (counts.get(short) ?? 0) + 1);
  }
  return [...groups].map(([group, buckets]) => {
    const short = shortName(group);
    return { group, label: localizeQuotaLabel(counts.get(short) === 1 ? short : group), windows: buckets };
  });
}

export function quotaPeriod(w: UsageWindow, compact = false) {
  const minutes = w.windowDurationMins;
  if (minutes === 43200) return compact ? "mo" : "Monthly";
  if (minutes === 10080) return compact ? "wk" : "Weekly";
  if (minutes > 0) {
    if (minutes % 1440 === 0) return minutes / 1440 + "d";
    return minutes % 60 === 0 ? minutes / 60 + "h" : minutes + "m";
  }
  return (w.windowName ?? w.label?.split(" · ").slice(1).join(" · ") ?? "")
    .replace(/\s*limit remaining$/i, "")
    .trim();
}

export function shortestFirst(a: UsageWindow, b: UsageWindow) {
  return (
    (a.windowDurationMins || Infinity) - (b.windowDurationMins || Infinity)
  );
}

export function quotaPace(w: UsageWindow, observedAt: number | undefined, now: number) {
  const end = w.resetsAt * 1000;
  const duration = w.windowDurationMins * 60000;
  const start = end - duration;
  if (!observedAt || duration <= 0 || now >= end || observedAt <= start || observedAt >= end || observedAt > now) return null;
  const elapsed = (observedAt - start) / duration * 100;
  const exhaustion = w.usedPercent > elapsed && w.usedPercent < 100
    ? start + (observedAt - start) * 100 / w.usedPercent
    : null;
  return { elapsed, exhaustion };
}

export function footerWindows(windows: UsageWindow[]) {
  const selected: UsageWindow[] = [];
  for (const minutes of [300, 10080]) {
    const matches = windows.filter((w) => w.windowDurationMins === minutes);
    if (matches.length) selected.push(matches.reduce((a, b) => a.usedPercent >= b.usedPercent ? a : b));
  }
  return selected.length ? selected : [...windows].sort(shortestFirst).slice(0, 3);
}
