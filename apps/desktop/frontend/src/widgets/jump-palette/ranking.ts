import {
  buildPaletteDocument,
  type PaletteDocument,
} from "./match/palette-document";
import { matchPaletteDocument } from "./match/match-document";
import {
  comparePaletteEntityRanks,
  preparePaletteActivity,
  type PaletteEntityRankInput,
} from "./match/palette-ranking";
import type { MatchRange } from "./match/normalized-text";
import { preparePaletteQuery } from "./match/palette-query";

export interface Target {
  id: string;
  title: string;
  detail: string;
  section: string;
  project?: string;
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
export function recentTargets(targets: Target[]) {
  return targets
    .filter(
      (t) =>
        (t.kind === "agent-session" || t.kind === "terminal") &&
        !(t.active && activityPriority(t.status) === 3),
    )
    .sort(
      (a, b) =>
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
const documents = new WeakMap<Target, PaletteDocument>();
function documentFor(row: Target) {
  const cached = documents.get(row);
  if (cached) return cached;
  const document = buildPaletteDocument({
    id: row.id,
    evidence: [],
    visibleFields: [
      {
        id: "title",
        text: row.title,
        profile: "structured-label",
        role: "primary",
        destinationEligible: true,
      },
      {
        id: "detail",
        text: row.detail,
        profile: "structured-label",
        role: "container",
        destinationEligible: false,
      },
      {
        id: "extra",
        text: row.extra ?? "",
        profile: "structured-label",
        role: "container",
        destinationEligible: false,
      },
      ...(row.reviews ?? []).map((text) => ({
        id: text,
        text,
        profile: "identifier" as const,
        role: "secondary" as const,
        destinationEligible: true,
        identifier: { kind: "number" as const, sigil: text[0] as "#" | "!" },
      })),
    ],
  });
  documents.set(row, document);
  return document;
}
export function rankTargets(rows: Target[], text: string) {
  const query = preparePaletteQuery(text);
  if (query.state !== "ready") return [];
  const context = { nowMs: Date.now() };
  const results: (PaletteEntityRankInput & {
    id: string;
    ranges: readonly MatchRange[];
    detailRanges: readonly MatchRange[];
  })[] = [];
  const numbers = query.tokens.filter((t) => /^[#!]\d+$/.test(t.text));
  for (const row of rows) {
    if (numbers.some((t) => !row.reviews?.includes(t.text))) continue;
    const match = matchPaletteDocument({
      document: documentFor(row),
      tokens: query.tokens,
      normalizedQuery: query.normalized,
      tokenCountBeforeDeduplication: query.tokenCountBeforeDeduplication,
      exactIntent: numbers.length === 1 && query.tokens.length === 1,
    });
    if (match)
      results.push({
        id: row.id,
        rank: match.rank,
        identity: row.id,
        position: row.active ? -2 : row.current ? -1 : 0,
        activity: preparePaletteActivity(row.time, context),
        ranges: match.rangesByField.get("title") ?? [],
        detailRanges: match.rangesByField.get("detail") ?? [],
      });
  }
  return results
    .sort(comparePaletteEntityRanks)
    .map(({ id, ranges, detailRanges }) => ({ id, ranges, detailRanges }));
}
