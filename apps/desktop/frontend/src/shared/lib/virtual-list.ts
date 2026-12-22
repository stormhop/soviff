import { defaultRangeExtractor, measureElement, type Range, type VirtualItem, type Virtualizer } from "@tanstack/react-virtual";

type Scroller = Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">;

export function withPinned(range: Range, pinned: readonly (number | null | undefined)[]) {
  const rows = new Set(defaultRangeExtractor(range));
  for (const index of pinned) if (index != null && index >= 0 && index < range.count) rows.add(index);
  return [...rows].sort((a, b) => a - b);
}

export function holdsPosition(
  row: Pick<VirtualItem, "end">,
  growth: number,
  { scrollElement, scrollOffset }: { scrollElement: Scroller | null; scrollOffset: number | null },
) {
  if (!scrollElement || !scrollOffset || scrollOffset < 0) return false;
  const { scrollTop, scrollHeight, clientHeight } = scrollElement;
  const settled = Math.abs(scrollTop - scrollOffset) <= 1;
  const atEnd = scrollOffset + clientHeight >= scrollHeight - 1;
  return settled && (row.end <= scrollOffset || (growth > 0 && atEnd));
}

export function measureVisible<S extends Element>(row: Element, entry: ResizeObserverEntry | undefined, list: Virtualizer<S, Element>) {
  if (!list.scrollElement || list.scrollElement.getClientRects().length) return measureElement(row, entry, list);
  const index = list.indexFromElement(row);
  return list.itemSizeCache.get(list.options.getItemKey(index)) ?? list.options.estimateSize(index);
}
