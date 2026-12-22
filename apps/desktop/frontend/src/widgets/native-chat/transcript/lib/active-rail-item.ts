import type { NativeChatRailItem } from "./rail-ticks";

export type NativeChatRailVirtualItem = { index: number; start: number; end: number };

export const NATIVE_CHAT_FOLLOW_REARM_PX = 16;

export function scrollOffsetOfElement(element: HTMLElement, scroller: HTMLElement) {
  let top = 0;
  for (let node: Element | null = element; node instanceof HTMLElement; node = node.offsetParent) {
    if (node === scroller) return top;
    top += node.offsetTop;
  }
  return scroller.scrollTop + element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}

export function findActiveNativeChatRailItem({ ticks, virtualItems, scrollTop, clientHeight, scrollHeight, previousActiveId }: {
  ticks: readonly Pick<NativeChatRailItem, "id" | "slot">[];
  virtualItems: readonly NativeChatRailVirtualItem[];
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  previousActiveId: string | null;
}) {
  if (!ticks.length) return null;
  if (!virtualItems.length) return previousActiveId ?? ticks.at(-1)!.id;
  const rows = [...virtualItems].sort((a, b) => a.start - b.start);
  const following = scrollTop + clientHeight >= scrollHeight - NATIVE_CHAT_FOLLOW_REARM_PX;
  const above = rows.filter((row) => row.start <= scrollTop).length - 1;
  const current = following ? rows.at(-1)! : rows[Math.max(0, above)];
  const nextRowMissing = rows[above + 1]?.index !== current.index + 1;
  if (!following && above >= 0 && current.end <= scrollTop && nextRowMissing) return previousActiveId;
  return (ticks.filter((tick) => tick.slot <= current.index).at(-1) ?? ticks[0]).id;
}
