import { extractPinnedVirtualRange } from "@/lib/list-interaction/pinned-virtual-range";
import {
  measureVirtualRowRetainingHiddenSize,
  shouldAdjustListScroll,
} from "@/lib/list-interaction/virtualized-hidden-row-measurement";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";

const VIRTUALIZED_LIST_MIN_ROWS = 50;
const VIRTUALIZED_LIST_ROW_HEIGHT_PX = 24;
const VIRTUALIZED_LIST_OVERSCAN = 10;

function measureVirtualizedListScrollMargin(
  container: HTMLElement,
  scrollElement: HTMLElement,
): number {
  return Math.round(
    container.getBoundingClientRect().top -
      scrollElement.getBoundingClientRect().top +
      scrollElement.scrollTop,
  );
}

function observeVirtualizedListScrollMargin(
  container: HTMLElement,
  scrollElement: HTMLElement,
  onLayout: () => void,
): () => void {
  const resizeObserver = new ResizeObserver(onLayout);
  resizeObserver.observe(scrollElement);
  let observedChildren = new Set<Element>();

  const observeScrollerChildren = (): void => {
    const currentChildren = new Set(scrollElement.children);

    for (const child of observedChildren) {
      if (!currentChildren.has(child)) {
        resizeObserver.unobserve(child);
      }
    }
    for (const child of currentChildren) {
      if (child !== container) {
        resizeObserver.observe(child);
      }
    }
    observedChildren = currentChildren;
  };
  observeScrollerChildren();

  const mutationObserver = new MutationObserver(() => {
    observeScrollerChildren();
    onLayout();
  });
  mutationObserver.observe(scrollElement, { childList: true });

  return () => {
    resizeObserver.disconnect();
    mutationObserver.disconnect();
  };
}

type RenderRow<TRow> = (row: TRow, index: number) => React.ReactNode;

function ListContent<TRow>({ row, index, render }: { row: TRow; index: number; render: RenderRow<TRow> }) {
  return render(row, index);
}

const RowContent = memo(ListContent) as typeof ListContent;

export function VirtualizedList<TRow>({
  rows,
  getRowKey,
  renderRow,
  scrollElement,
  estimateRowHeightPx = VIRTUALIZED_LIST_ROW_HEIGHT_PX,
  estimateRowHeight,
  overscan = VIRTUALIZED_LIST_OVERSCAN,
  activeRowKey,
  activeRowAlign = "auto",
  revealActiveRowOnKeyChangeOnly = false,
  minimumRows = VIRTUALIZED_LIST_MIN_ROWS,
  announceListPosition = false,
  hasUnloadedRows,
}: {
  rows: readonly TRow[];
  getRowKey: (row: TRow, index: number) => string;
  renderRow: RenderRow<TRow>;

  scrollElement: HTMLElement | null;

  estimateRowHeightPx?: number;
  estimateRowHeight?: (row: TRow, index: number) => number;
  overscan?: number;

  activeRowKey?: string;
  activeRowAlign?: "auto" | "center";

  revealActiveRowOnKeyChangeOnly?: boolean;
  minimumRows?: number;

  announceListPosition?: boolean;

  hasUnloadedRows?: boolean;
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);

  const revealedRef = useRef<{
    key: string;
    scrollElement: HTMLElement;
  } | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const virtualize = rows.length > minimumRows;
  const activeIndex = useMemo(
    () => !virtualize || activeRowKey === undefined
      ? -1
      : rows.findIndex((row, index) => getRowKey(row, index) === activeRowKey),
    [virtualize, activeRowKey, rows, getRowKey],
  );
  const itemKey = useCallback((index: number) => getRowKey(rows[index], index), [rows, getRowKey]);
  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      return extractPinnedVirtualRange(range, [activeIndex]);
    },
    [activeIndex],
  );

  useLayoutEffect(() => {
    if (!virtualize) {
      return;
    }
    const container = containerRef.current;
    if (!container || !scrollElement) {
      return;
    }

    const updateMargin = (): void => {
      const nextMargin = measureVirtualizedListScrollMargin(
        container,
        scrollElement,
      );
      setScrollMargin((current) =>
        current === nextMargin ? current : nextMargin,
      );
    };

    updateMargin();
    return observeVirtualizedListScrollMargin(
      container,
      scrollElement,
      updateMargin,
    );
  }, [scrollElement, virtualize]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    measureElement: measureVirtualRowRetainingHiddenSize,

    enabled: virtualize && scrollElement !== null,
    getScrollElement: () => scrollElement,
    estimateSize: (index) => {
      const row = rows[index];
      return estimateRowHeight && row !== undefined
        ? estimateRowHeight(row, index)
        : estimateRowHeightPx;
    },
    overscan,
    useAnimationFrameWithResizeObserver: true,
    rangeExtractor,
    scrollMargin,

    initialOffset: () => scrollElement?.scrollTop ?? 0,

    getItemKey: itemKey,
  });
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = shouldAdjustListScroll;

  useLayoutEffect(() => {
    if (!scrollElement || activeRowKey === undefined) {
      revealedRef.current = null;
      return;
    }
    if (!virtualize) {
      if (revealActiveRowOnKeyChangeOnly) {
        revealedRef.current = { key: activeRowKey, scrollElement };
      }
      return;
    }
    const revealed = revealedRef.current;
    if (
      activeIndex < 0 ||
      (revealActiveRowOnKeyChangeOnly &&
        revealed?.key === activeRowKey &&
        revealed.scrollElement === scrollElement)
    ) {
      return;
    }
    revealedRef.current = { key: activeRowKey, scrollElement };
    virtualizer.scrollToIndex(activeIndex, { align: activeRowAlign });
  }, [
    activeIndex,
    activeRowKey,
    activeRowAlign,
    revealActiveRowOnKeyChangeOnly,
    scrollElement,
    virtualize,
    virtualizer,
  ]);

  const announcedSetSize = hasUnloadedRows ? -1 : rows.length;

  if (!virtualize) {
    return <>{rows.map((row, index) => (
      <RowContent key={getRowKey(row, index)} row={row} index={index} render={renderRow} />
    ))}</>;
  }

  return (
    <div
      ref={containerRef}
      data-testid="virtualized-list"
      role={announceListPosition ? "list" : undefined}
      className="virtualized-list relative w-full"
      style={{ height: virtualizer.getTotalSize() }}
    >
      {virtualizer.getVirtualItems().map((item) => {
        const row = rows[item.index];
        if (row === undefined) {
          return null;
        }
        return (
          <div
            key={item.key}
            ref={virtualizer.measureElement}
            data-index={item.index}
            role={announceListPosition ? "listitem" : undefined}
            aria-setsize={announceListPosition ? announcedSetSize : undefined}
            aria-posinset={announceListPosition ? item.index + 1 : undefined}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${item.start - scrollMargin}px)` }}
          >
            <RowContent row={row} index={item.index} render={renderRow} />
          </div>
        );
      })}
    </div>
  );
}
