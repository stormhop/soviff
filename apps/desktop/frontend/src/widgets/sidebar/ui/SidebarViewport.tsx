import { memo, useMemo, useRef, useCallback, useLayoutEffect, type ReactNode } from "react";
import { useVirtualizer, elementScroll, type Range } from "@tanstack/react-virtual";
import { extractPinnedVirtualRange } from "../../../shared/lib/list-interaction/pinned-virtual-range";
import type { Row } from "../model/sidebar-rows";

const SidebarRow = memo(function SidebarRow({ row, render }: { row: Row; render: (row: Row) => ReactNode }) {
  return render(row);
});

let savedAnchor: { key: string; offset: number } | undefined;

const rowHeight = { workspace: 32, project: 36, "section-header": 40, empty: 24 };

export function SidebarViewport({
  rows,
  focus,
  render,
}: {
  rows: Row[];
  focus: { id: string };
  render: (row: Row) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const restore = useRef(savedAnchor);
  const scrollTarget = useRef<number | null>(null);
  const sticky = useRef(-1);
  const large = rows.length > 50;
  const headers = useMemo(() => rows.flatMap((r, i) => (r.type === "section-header" ? [i] : [])), [rows]);
  const active = rows.findIndex((r) => r.key === focus.id);
  const virtual = useVirtualizer({
    enabled: large,
    count: rows.length,
    scrollToFn(offset, options, instance) {
      scrollTarget.current = offset + (options.adjustments ?? 0);
      elementScroll(offset, options, instance);
    },
    getScrollElement: () => ref.current,
    getItemKey: useCallback((i: number) => rows[i].key, [rows]),
    estimateSize: (i) => rowHeight[rows[i].type],
    measureElement: (el, entry, instance) => {
      const height = entry?.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height;
      return (
        height ||
        instance.itemSizeCache.get(el.getAttribute("data-row") ?? "") ||
        instance.options.estimateSize(instance.indexFromElement(el))
      );
    },
    rangeExtractor: useCallback(
      (range: Range) => {
        sticky.current = headers.filter((i) => i <= range.startIndex).at(-1) ?? -1;
        return extractPinnedVirtualRange(range, [active, sticky.current]);
      },
      [headers, active],
    ),
    overscan: 10,
    scrollPaddingStart: 0,
  });
  useLayoutEffect(() => {
    const anchor = restore.current;
    const element = ref.current;
    if (!element || !anchor || !element.clientHeight) return;
    const index = rows.findIndex((row) => row.key === anchor.key);
    if (index < 0) return;
    restore.current = undefined;
    if (large) {
      const offset = virtual.getOffsetForIndex(index, "start");
      if (offset) virtual.scrollToOffset(offset[0] + anchor.offset);
    } else {
      const row = element.querySelector<HTMLElement>('[data-row="' + CSS.escape(anchor.key) + '"]');
      if (row)
        element.scrollTop +=
          row.getBoundingClientRect().top - element.getBoundingClientRect().top + anchor.offset;
    }
  }, [large, rows, virtual]);
  const last = useRef<typeof focus | null>(null);
  useLayoutEffect(() => {
    if (!focus.id) {
      last.current = null;
      return;
    }
    if (last.current === focus || active < 0) return;
    last.current = focus;
    if (large) virtual.scrollToIndex(active, { align: "auto" });
    const card = ref.current?.querySelector<HTMLElement>(
      '[data-row="' + CSS.escape(focus.id) + '"] [data-card]',
    );
    if (!large) card?.scrollIntoView({ block: "nearest" });
    card?.focus({ preventScroll: true });
  }, [active, focus, large, virtual]);
  return (
    <div
      ref={ref}
      className="ws-scroll"
      onScroll={(event) => {
        const el = event.currentTarget;
        if (!el.clientHeight) return;
        const offset = el.scrollTop;
        const target = scrollTarget.current;
        scrollTarget.current = null;
        if (target !== null && Math.abs(offset - Math.min(target, el.scrollHeight - el.clientHeight)) < 2)
          return;
        restore.current = undefined;
        if (large) {
          const row = virtual.getVirtualItemForOffset(offset);
          if (row) savedAnchor = { key: String(row.key), offset: offset - row.start };
        } else {
          const top = el.getBoundingClientRect().top;
          for (const row of el.querySelectorAll<HTMLElement>("[data-row]:not(.ws-sticky)")) {
            const box = row.getBoundingClientRect();
            if (box.bottom > top) {
              savedAnchor = { key: row.dataset.row!, offset: top - box.top };
              break;
            }
          }
        }
      }}
    >
      <div style={large ? { height: virtual.getTotalSize(), position: "relative" } : undefined}>
        {large
          ? virtual.getVirtualItems().map((item) => {
              const row = rows[item.index];
              const pinned = item.index === sticky.current;
              return (
                <div
                  key={item.key}
                  ref={virtual.measureElement}
                  data-index={item.index}
                  data-row={row.key}
                  style={
                    pinned
                      ? { position: "sticky", top: 0, zIndex: 1 }
                      : {
                          position: "absolute",
                          top: 0,
                          width: "100%",
                          transform: "translateY(" + item.start + "px)",
                        }
                  }
                >
                  <SidebarRow row={row} render={render} />
                </div>
              );
            })
          : rows.map((row) => (
              <div
                data-row={row.key}
                className={row.type === "section-header" ? "ws-sticky" : undefined}
                key={row.key}
              >
                <SidebarRow row={row} render={render} />
              </div>
            ))}
      </div>
    </div>
  );
}
