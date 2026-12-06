import type { VirtualItem, Virtualizer } from "@tanstack/react-virtual";

export function shouldAdjustTranscriptScroll(
  item: VirtualItem,
  instance: Pick<
    Virtualizer<HTMLDivElement, Element>,
    "scrollOffset" | "itemSizeCache" | "scrollDirection"
  >,
  scrollTop: number | undefined,
): boolean {
  const offset = instance.scrollOffset ?? 0;
  if (Math.abs((scrollTop ?? offset) - offset) > 1) return false;
  return instance.itemSizeCache.has(item.key)
    ? item.end <= offset && instance.scrollDirection !== "backward"
    : item.start < offset;
}
