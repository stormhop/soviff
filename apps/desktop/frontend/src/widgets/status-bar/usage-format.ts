import type { UsageWindow } from "../../shared/api/provider-usage";

export function resetTime(timestamp: number, now: number) {
  if (!timestamp) return "";
  const ms = timestamp * 1000 - now;
  if (ms <= 0) return "now";
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  if (!hours) return minutes + "m";
  if (hours < 24)
    return hours + "h" + (minutes % 60 ? " " + (minutes % 60) + "m" : "");
  return (
    Math.floor(hours / 24) + "d" + (hours % 24 ? " " + (hours % 24) + "h" : "")
  );
}

export function quotaPercent(w: UsageWindow, remaining: boolean) {
  return Math.round(remaining ? 100 - w.usedPercent : w.usedPercent);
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
  const names = [...groups.keys()];
  return [...groups].map(([group, buckets]) => {
    const short = shortName(group);
    const collision = names.some(
      (name) => name !== group && shortName(name) === short,
    );
    return { group, label: collision ? group : short, windows: buckets };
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
