
import type { NativeChatRailItem } from "./rail-ticks";

export const NATIVE_CHAT_FOLLOW_REARM_PX = 16;

export const ALIGN_ARRIVED_PX = 2;

export type NativeChatRailVirtualItem = {
  index: number;
  start: number;
  end: number;
};

type NativeChatRailTick = Pick<NativeChatRailItem, "id" | "slot">;

export function nativeChatScrollOffsetWithin(
  element: HTMLElement,
  container: HTMLElement
): number | null {
  let top = 0;
  let node: HTMLElement | null = element;
  while (node !== null && node !== container) {
    top += node.offsetTop;
    const parent = node.offsetParent as HTMLElement | null | undefined;
    node = parent && typeof parent.offsetTop === "number" ? parent : null;
  }
  return node === container ? top : null;
}

export function rectScrollOffsetWithin(element: HTMLElement, container: HTMLElement): number {
  return (
    container.scrollTop +
    element.getBoundingClientRect().top -
    container.getBoundingClientRect().top
  );
}

export function scrollOffsetOfElement(element: HTMLElement, container: HTMLElement): number {
  const offset = nativeChatScrollOffsetWithin(element, container);
  return offset !== null ? offset : rectScrollOffsetWithin(element, container);
}

export function measureDomRailItems(
  stack: HTMLElement | null,
  container: HTMLElement | null
): NativeChatRailVirtualItem[] {
  if (!stack || !container) return [];
  const nodes = stack.querySelectorAll<HTMLElement>("[data-index]");
  const items: NativeChatRailVirtualItem[] = [];
  for (const node of nodes) {
    const raw = node.getAttribute("data-index");
    if (raw === null) continue;
    const index = Number(raw);
    if (!Number.isInteger(index) || index < 0) continue;
    const start = scrollOffsetOfElement(node, container);
    const height = node.offsetHeight || node.getBoundingClientRect().height;
    items.push({ index, start, end: start + height });
  }
  items.sort((a, b) => a.index - b.index);
  return items;
}

function railTickOf(ticks: readonly NativeChatRailTick[], index: number): string | null {
  for (let i = ticks.length - 1; i >= 0; i -= 1) {
    const tick = ticks[i];
    if (tick && tick.slot <= index) {
      return tick.id;
    }
  }
  return ticks[0]?.id ?? null;
}

export function findActiveNativeChatRailItem({
  ticks,
  virtualItems,
  scrollTop,
  clientHeight,
  scrollHeight,
  previousActiveId,
}: {
  ticks: readonly NativeChatRailTick[];
  virtualItems: readonly NativeChatRailVirtualItem[];
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  previousActiveId: string | null;
}): string | null {
  if (ticks.length === 0) {
    return null;
  }
  if (virtualItems.length === 0) {
    return previousActiveId ?? ticks[ticks.length - 1]?.id ?? null;
  }

  const atBottom = scrollHeight - clientHeight - scrollTop <= NATIVE_CHAT_FOLLOW_REARM_PX;
  if (atBottom) {
    const last = virtualItems[virtualItems.length - 1];
    return last === undefined ? previousActiveId : railTickOf(ticks, last.index);
  }

  let fold: NativeChatRailVirtualItem | undefined;
  for (const item of virtualItems) {
    if (item.start <= scrollTop && (fold === undefined || item.start > fold.start)) {
      fold = item;
    }
  }
  if (fold === undefined) {
    return railTickOf(ticks, virtualItems[0]?.index ?? -1);
  }
  if (fold.end <= scrollTop && !virtualItems.some((item) => item.index === fold.index + 1)) {
    return previousActiveId;
  }
  return railTickOf(ticks, fold.index);
}
