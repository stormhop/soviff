import { msg } from "../../../../shared/i18n/use-translate";
import type { ChatRow } from "./chat-rows";

export type NativeChatRailItem = {
  id: string;
  slot: number;
  index: number;
  text: string;
  hasImages: boolean;
  createdAt?: string;
};
type Mark = { start: number; end: number };

const TICK_HEIGHT = 11;
const SEARCHED_LENGTH = 200;
const REVIEW_CONTEXT = "\n\n--- Current review context ---\n";
export const NATIVE_CHAT_RAIL_MAX_TICKS = 20;

const oneLine = (text: string) => text.trim().split(/\s+/).join(" ");
const isSame = (a: NativeChatRailItem, b?: NativeChatRailItem) =>
  !!b && (Object.keys(a) as (keyof NativeChatRailItem)[]).every((key) => a[key] === b[key]);

export function nativeChatRailTickCapacity(paneHeight: number) {
  const fitting = Math.trunc((paneHeight * 0.7) / TICK_HEIGHT);
  return Math.max(3, Math.min(fitting, NATIVE_CHAT_RAIL_MAX_TICKS));
}

export function buildNativeChatRailItems(rows: readonly ChatRow[], previous: readonly NativeChatRailItem[] = []): readonly NativeChatRailItem[] {
  let changed = false;
  const items = rows.flatMap((row, slot) => (row.kind === "user" ? [{ row, slot }] : [])).map(({ row, slot }, index) => {
    const item: NativeChatRailItem = {
      id: row.key,
      slot,
      index,
      text: oneLine(row.text.split(REVIEW_CONTEXT, 1)[0]),
      hasImages: !!row.images,
      createdAt: row.createdAt,
    };
    if (isSame(item, previous[index])) return previous[index];
    changed = true;
    return item;
  });
  return changed || items.length !== previous.length ? items : previous;
}

export function nativeChatRailItemLabel({ text, hasImages }: Pick<NativeChatRailItem, "text" | "hasImages">) {
  return text || (hasImages ? msg("Image attachment") : msg("Message"));
}

export function nativeChatRailReplyPreview(rows: readonly ChatRow[], slot: number) {
  const next = rows.findIndex((row, i) => i > slot && row.kind === "user");
  const reply = rows.slice(slot + 1, next < 0 ? undefined : next).find((row) => row.kind === "assistant" && row.text.trim());
  return reply && "text" in reply ? oneLine(reply.text) : "";
}

export function filterNativeChatRailItems(items: readonly NativeChatRailItem[], query: string) {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return items.map((item) => ({ item, match: null as Mark | null }));
  return items.flatMap((item) => {
    const start = item.text.slice(0, SEARCHED_LENGTH).toLocaleLowerCase().indexOf(term);
    return start < 0 ? [] : [{ item, match: { start, end: start + term.length } as Mark | null }];
  });
}

export function nativeChatRailRowDisplay(label: string, match: Mark | null): { text: string; mark: Mark | null } {
  if (!match?.start) return { text: label, mark: match };
  return { text: `…${label.slice(match.start)}`, mark: { start: 1, end: match.end - match.start + 1 } };
}

export function selectNativeChatRailTicks<T extends { id: string }>({ items, keepIds = [], maxTicks = NATIVE_CHAT_RAIL_MAX_TICKS }: {
  items: readonly T[];
  keepIds?: readonly (string | null | undefined)[];
  maxTicks?: number;
}): readonly T[] {
  if (items.length <= maxTicks) return items;
  const last = items.length - 1;
  const marks = Array.from({ length: maxTicks }, (_, i) => Math.round((i / (maxTicks - 1)) * last));
  const pinned = new Set([0, maxTicks - 1]);
  for (const id of keepIds) {
    const wanted = items.findIndex((item) => item.id === id);
    if (wanted < 0) continue;
    const free = marks.map((mark, i) => ({ i, gap: Math.abs(mark - wanted) })).filter(({ i, gap }) => !gap || !pinned.has(i));
    const nearest = free.sort((a, b) => a.gap - b.gap)[0];
    if (!nearest) break;
    marks[nearest.i] = wanted;
    pinned.add(nearest.i);
  }
  const chosen = new Set(marks);
  return items.filter((_, i) => chosen.has(i));
}
