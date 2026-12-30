import { memo, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { useVirtualizer, type Range, type VirtualItem } from "@tanstack/react-virtual";
import { holdsPosition, measureVisible, withPinned } from "../lib/virtual-list";

export type ListPosition = { scroll: number; sizes?: VirtualItem[] };
export type ListHandle = { snapshot: () => ListPosition; reveal: (index: number, align: "start" | "center") => void };

type Render<Row> = (row: Row, index: number) => ReactNode;

const Cell = memo(function Cell({ row, index, render }: { row: unknown; index: number; render: Render<never> }) {
  return render(row as never, index);
});

export function VirtualizedList<Row>({
  rows, getRowKey, renderRow, scrollElement, estimateRowHeightPx = 24, estimateRowHeight, overscan = 10,
  activeRowKey, activeRowAlign = "auto", onVisibleIndex, revealOnce, minimumRows = 50, ref, initialPosition,
}: {
  ref?: Ref<ListHandle>;
  initialPosition?: ListPosition;
  rows: readonly Row[];
  getRowKey: (row: Row, index: number) => string;
  renderRow: Render<Row>;
  scrollElement: HTMLElement | null;
  estimateRowHeightPx?: number;
  estimateRowHeight?: (row: Row, index: number) => number;
  overscan?: number;
  activeRowKey?: string;
  onVisibleIndex?: (index: number) => void;
  activeRowAlign?: "auto" | "center";
  revealOnce?: boolean;
  minimumRows?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const revealed = useRef<unknown[]>([]);
  const [offset, setOffset] = useState(0);
  const windowed = rows.length > minimumRows;
  const active = useMemo(
    () => (windowed && activeRowKey !== undefined ? rows.findIndex((row, i) => getRowKey(row, i) === activeRowKey) : -1),
    [windowed, activeRowKey, rows, getRowKey],
  );
  const list = useVirtualizer({
    count: rows.length,
    enabled: windowed && !!scrollElement,
    getScrollElement: () => scrollElement,
    getItemKey: useCallback((i: number) => getRowKey(rows[i], i), [rows, getRowKey]),
    estimateSize: (i) => (rows[i] !== undefined && estimateRowHeight?.(rows[i], i)) || estimateRowHeightPx,
    measureElement: measureVisible,
    rangeExtractor: useCallback((range: Range) => withPinned(range, [active]), [active]),
    initialOffset: () => initialPosition?.scroll ?? scrollElement?.scrollTop ?? 0,
    initialMeasurementsCache: initialPosition?.sizes,
    useAnimationFrameWithResizeObserver: true,
    scrollMargin: offset,
    overscan,
  });
  list.shouldAdjustScrollPositionOnItemSizeChange = holdsPosition;
  useImperativeHandle(ref, () => ({
    reveal: (index, align) => list.scrollToIndex(index, { align }),
    snapshot: () => ({ scroll: scrollElement?.scrollTop ?? 0, sizes: windowed ? list.takeSnapshot() : undefined }),
  }), [list, scrollElement, windowed]);

  useLayoutEffect(() => {
    if (!windowed || !scrollElement) return;
    const place = () => {
      if (!host.current) return;
      const top = host.current.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top;
      setOffset(Math.round(top + scrollElement.scrollTop));
    };
    const sizes = new ResizeObserver(place);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(scrollElement);
      for (const child of scrollElement.children) if (child !== host.current) sizes.observe(child);
      place();
    };
    const children = new MutationObserver(watch);
    children.observe(scrollElement, { childList: true });
    watch();
    return () => {
      sizes.disconnect();
      children.disconnect();
    };
  }, [windowed, scrollElement]);

  useLayoutEffect(() => {
    if (!scrollElement || (windowed && active < 0)) return;
    const [key, element] = revealed.current;
    revealed.current = [activeRowKey, scrollElement];
    if (!windowed || (revealOnce && key === activeRowKey && element === scrollElement)) return;
    list.scrollToIndex(active, { align: activeRowAlign });
  }, [windowed, scrollElement, active, activeRowKey, activeRowAlign, revealOnce, list]);

  const items = windowed ? list.getVirtualItems() : [];
  const first = windowed ? list.range?.startIndex ?? 0 : 0;
  useLayoutEffect(() => onVisibleIndex?.(first), [first, onVisibleIndex]);
  const render = renderRow as Render<never>;
  if (!windowed) return rows.map((row, i) => <Cell key={getRowKey(row, i)} row={row} index={i} render={render} />);
  return (
    <div ref={host} data-testid="virtualized-list" className="virtualized-list relative w-full" style={{ height: list.getTotalSize() }}>
      {items.map(({ key, index, start }) => index < rows.length && (
        <div key={key} ref={list.measureElement} data-index={index} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${start - offset}px)` }}>
          <Cell row={rows[index]} index={index} render={render} />
        </div>
      ))}
    </div>
  );
}
