import type { AgentSession } from "../session-history/session-library";
import { joinRanges, matchTerm, queryTerms, type TextRange } from "./fuzzy";

export interface Target {
  id: string;
  title: string;
  detail: string;
  section: string;
  project?: string;
  outside?: boolean;
  space?: string;
  workspace?: string;
  extra?: string;
  reviews?: string[];
  time?: number;
  status?: string;
  active?: boolean;
  current?: boolean;
  tab?: string;
  entity?: string;
  kind?: string;
  agent?: string;
  session?: AgentSession;
  empty?: boolean;
}
function activityPriority(status?: string) {
  if (
    ["waiting_approval", "paused", "failed", "blocked"].includes(status ?? "")
  )
    return 0;
  if (status === "completed") return 1;
  if (status === "running" || status === "starting") return 2;
  return 3;
}
export const spaceOrder = (a: Pick<Target, "outside">, b: Pick<Target, "outside">) => Number(!!a.outside) - Number(!!b.outside);
export function recentTargets(targets: Target[]) {
  return targets
    .filter(
      (t) =>
        (t.kind === "agent-session" || t.kind === "terminal") &&
        !t.empty &&
        !(t.active && activityPriority(t.status) === 3),
    )
    .sort(
      (a, b) =>
        spaceOrder(a, b) ||
        activityPriority(a.status) - activityPriority(b.status) ||
        (b.time ?? 0) - (a.time ?? 0),
    );
}
export function freezeRecent(targets: Target[]) {
  return recentTargets(targets).map((t) => t.id);
}
export function visibleRecent(
  ids: readonly string[],
  targets: Map<string, Target>,
) {
  return ids.map((id) => targets.get(id)).filter((row): row is Target => !!row);
}
const fields = [
  { read: (row: Target) => row.title, weight: 1 },
  { read: (row: Target) => row.detail, weight: 0.55 },
  { read: (row: Target) => row.extra ?? "", weight: 0.45 },
] as const;

function matchRow(row: Target, terms: string[]) {
  const ranges: TextRange[][] = [[], [], []];
  let score = 0;
  for (const term of terms) {
    if (/^[#!]\d+$/.test(term)) {
      if (!row.reviews?.includes(term)) return null;
      score += 100;
      continue;
    }
    let best = 0;
    fields.forEach(({ read, weight }, i) => {
      const match = matchTerm(read(row), term);
      if (!match) return;
      ranges[i].push(...match.ranges);
      best = Math.max(best, match.score * weight);
    });
    if (!best) return null;
    score += best;
  }
  return {
    id: row.id,
    score: score / terms.length,
    ranges: joinRanges(ranges[0]),
    detailRanges: joinRanges(ranges[1]),
  };
}

export function rankTargets(rows: Target[], text: string) {
  const terms = queryTerms(text);
  if (!terms.length) return [];
  const place = (row: Target) => (row.active ? 2 : row.current ? 1 : 0);
  return rows
    .flatMap((row) => {
      const match = matchRow(row, terms);
      return match ? [{ row, match }] : [];
    })
    .sort(
      (a, b) =>
        spaceOrder(a.row, b.row) ||
        b.match.score - a.match.score ||
        place(b.row) - place(a.row) ||
        (b.row.time ?? 0) - (a.row.time ?? 0) ||
        a.row.title.length - b.row.title.length,
    )
    .map(({ match: { id, ranges, detailRanges } }) => ({ id, ranges, detailRanges }));
}
