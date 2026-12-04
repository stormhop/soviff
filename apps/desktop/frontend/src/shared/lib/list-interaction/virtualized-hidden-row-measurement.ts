import { measureElement, type Virtualizer } from "@tanstack/react-virtual";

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
