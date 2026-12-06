import { msg } from "../../../../shared/i18n/use-translate";
import type { ChatRow } from "./chat-rows";

/** The rail never draws more ticks than this; a longer thread is sampled, and past it, listed. */
export const NATIVE_CHAT_RAIL_MAX_TICKS = 20;

/** Each tick's hit height: 4.5px padding either side of a 2px mark. */
export const NATIVE_CHAT_RAIL_TICK_PITCH_PX = 11;
const NATIVE_CHAT_RAIL_MIN_TICKS = 3;
/** The rail is centered in the list, so this share leaves room above and below it before the composer. */
const NATIVE_CHAT_RAIL_MAX_HEIGHT_SHARE = 0.7;

/** Ticks that fit within 70% of the list pane's height, capped at the long-thread maximum. */
export function nativeChatRailTickCapacity(listHeight: number): number {
  const fit = Math.floor(
    (listHeight * NATIVE_CHAT_RAIL_MAX_HEIGHT_SHARE) / NATIVE_CHAT_RAIL_TICK_PITCH_PX
  );
  return Math.min(NATIVE_CHAT_RAIL_MAX_TICKS, Math.max(NATIVE_CHAT_RAIL_MIN_TICKS, fit));
}

export type NativeChatRailItem = {
  id: string;
  slot: number;
  index: number;
  text: string;
  hasImages: boolean;
  createdAt?: string;
};

function collapsePreviewText(text: string): string {
  const main = text.split("\n\n--- Current review context ---\n")[0] ?? text;
  return main.replace(/\s+/g, " ").trim();
}

export function buildNativeChatRailItems(
  rows: readonly ChatRow[],
  previous: readonly NativeChatRailItem[] = []
): readonly NativeChatRailItem[] {
  const items: NativeChatRailItem[] = [];
  for (let slot = 0; slot < rows.length; slot += 1) {
    const row = rows[slot];
    if (!row || row.kind !== "user") {
      continue;
    }
    const index = items.length;
    const text = collapsePreviewText(row.text);
    const hasImages = Boolean(row.images && row.images > 0);
    const prior = previous[index];
    items.push(
      prior?.id === row.key &&
        prior.slot === slot &&
        prior.index === index &&
        prior.text === text &&
        prior.hasImages === hasImages &&
        prior.createdAt === row.createdAt
        ? prior
        : {
            id: row.key,
            slot,
            index,
            text,
            hasImages,
            createdAt: row.createdAt,
          }
    );
  }
  return items.length === previous.length && items.every((item, i) => item === previous[i])
    ? previous
    : items;
}

export function nativeChatRailItemLabel(item: Pick<NativeChatRailItem, "text" | "hasImages">): string {
  if (item.text.length > 0) {
    return item.text;
  }
  return item.hasImages ? msg("Image attachment") : msg("Message");
}

export function nativeChatRailReplyPreview(rows: readonly ChatRow[], slot: number): string {
  for (let i = slot + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row) continue;
    if (row.kind === "user") break;
    if (row.kind === "assistant" && row.text.trim()) {
      return row.text.replace(/\s+/g, " ").trim();
    }
  }
  return "";
}

export type NativeChatRailMatch = { start: number; end: number };

export type NativeChatRailResult = {
  item: NativeChatRailItem;
  match: NativeChatRailMatch | null;
};

const OUTLINE_PREVIEW_MAX_CHARS = 200;

export function filterNativeChatRailItems(
  items: readonly NativeChatRailItem[],
  query: string
): readonly NativeChatRailResult[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle.length === 0) {
    return items.map((item) => ({ item, match: null }));
  }
  const results: NativeChatRailResult[] = [];
  for (const item of items) {
    const haystack = item.text.slice(0, OUTLINE_PREVIEW_MAX_CHARS).toLocaleLowerCase();
    const at = haystack.indexOf(needle);
    if (at === -1) continue;
    results.push({
      item,
      match: { start: at, end: at + needle.length },
    });
  }
  return results;
}

export type NativeChatRailRowDisplay = {
  text: string;
  mark: NativeChatRailMatch | null;
};

const LEADING_ELLIPSIS = "…";

export function nativeChatRailRowDisplay(
  label: string,
  match: NativeChatRailMatch | null
): NativeChatRailRowDisplay {
  if (match === null || match.start <= 0) {
    return { text: label, mark: match };
  }
  const shift = LEADING_ELLIPSIS.length - match.start;
  return {
    text: LEADING_ELLIPSIS + label.slice(match.start),
    mark: { start: LEADING_ELLIPSIS.length, end: match.end + shift },
  };
}

/** Sample evenly while keeping both ends, the active tick and every focused/previewed tick. */
export function selectNativeChatRailTicks<T extends { id: string }>({
  items,
  keepIds = [],
  maxTicks = NATIVE_CHAT_RAIL_MAX_TICKS,
}: {
  items: readonly T[];
  keepIds?: readonly (string | null | undefined)[];
  maxTicks?: number;
}): readonly T[] {
  if (items.length <= maxTicks) {
    return items;
  }

  const maxIndex = items.length - 1;
  const sampled = new Set<number>();
  for (let slot = 0; slot < maxTicks; slot += 1) {
    sampled.add(Math.round((slot * maxIndex) / (maxTicks - 1)));
  }

  const kept = new Set<number>([0, maxIndex]);
  for (const id of keepIds) {
    const index = id == null ? -1 : items.findIndex((item) => item.id === id);
    if (index >= 0) {
      kept.add(index);
    }
  }
  for (const keep of kept) {
    if (sampled.has(keep)) {
      continue;
    }
    sampled.add(keep);

    let evict: number | null = null;
    let evictDistance = Number.POSITIVE_INFINITY;
    for (const index of sampled) {
      const distance = Math.abs(index - keep);
      if (!kept.has(index) && distance < evictDistance) {
        evict = index;
        evictDistance = distance;
      }
    }
    if (evict !== null) {
      sampled.delete(evict);
    }
  }

  const ordered: T[] = [];
  for (const index of Array.from(sampled).sort((left, right) => left - right)) {
    const item = items[index];
    if (item) {
      ordered.push(item);
    }
  }
  return ordered;
}
