import { measureElement, type VirtualItem, type Virtualizer } from "@tanstack/react-virtual";

export function shouldAdjustListScroll(
  item: Pick<VirtualItem, "end">,
  delta: number,
  list: {
    scrollElement: Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight"> | null;
    scrollOffset: number | null;
  },
): boolean {
  const node = list.scrollElement;
  const offset = list.scrollOffset ?? 0;
  if (!node || offset <= 0 || Math.abs(node.scrollTop - offset) > 1) return false;
  if (item.end <= offset) return true;
  return delta > 0 && node.scrollHeight - node.clientHeight - offset <= 1;
}

function hasLayoutBox(element: Element): boolean {
  return element.getClientRects().length > 0;
}

export function measureVirtualRowRetainingHiddenSize<
  TScrollElement extends Element,
>(
  element: Element,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<TScrollElement, Element>,
): number {
  const scrollElement = instance.scrollElement;
  if (scrollElement && !hasLayoutBox(scrollElement)) {
    const index = instance.indexFromElement(element);
    return (
      instance.itemSizeCache.get(instance.options.getItemKey(index)) ??
      instance.options.estimateSize(index)
    );
  }
  return measureElement(element, entry, instance);
}
