import { memo, useMemo, useRef, useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { useVirtualizer, elementScroll, type Range } from "@tanstack/react-virtual";
import { extractPinnedVirtualRange } from "../../../shared/lib/list-interaction/pinned-virtual-range";
import type { Row } from "../model/sidebar-rows";

const SidebarRow = memo(function SidebarRow({ row, render }: { row: Row; render: (row: Row) => ReactNode }) {
  return render(row);
});

let savedAnchor: { key: string; offset: number } | undefined;

const rowHeight = { workspace: 32, project: 36, "section-header": 40, empty: 24 };

function isStickyRow(row: Row) {
  return row.type === "section-header" || row.type === "project";
}

export function SidebarViewport({
  rows,
  focus,
  render,
}: {
  rows: Row[];
  focus: { id: string; reveal?: boolean };
  render: (row: Row) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const restore = useRef(savedAnchor);
  const revealAnimation = useRef<Animation | null>(null);
  const scrollTarget = useRef<number | null>(null);
  const sticky = useRef(-1);
  const large = rows.length > 50;
  const headers = useMemo(() => rows.flatMap((r, i) => (isStickyRow(r) ? [i] : [])), [rows]);
  const [activeSticky, setActiveSticky] = useState(() => (headers[0] === 0 ? 0 : -1));
  const syncSticky = useCallback(() => {
    const el = ref.current;
    if (!el || !headers.length) {
      setActiveSticky(-1);
      return;
    }
    if (!el.clientHeight) {
      setActiveSticky(headers[0] === 0 ? 0 : -1);
      return;
    }
    const top = el.getBoundingClientRect().top;
    let current = -1;
    for (const index of headers) {
      const key = rows[index]?.key;
      if (!key) continue;
      const rowEl = el.querySelector<HTMLElement>('[data-row="' + CSS.escape(key) + '"]');
      if (!rowEl) continue;
      if (rowEl.getBoundingClientRect().top - top <= 0.5) current = index;
      else break;
    }
    setActiveSticky((previous) => (previous === current ? previous : current));
  }, [headers, rows]);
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
    if (focus.id || !element || !anchor || !element.clientHeight) return;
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
  }, [focus.id, large, rows, virtual]);
  useLayoutEffect(() => {
    if (!large) syncSticky();
  }, [large, syncSticky]);
  useLayoutEffect(() => () => revealAnimation.current?.cancel(), []);
  const last = useRef<typeof focus | null>(null);
  useLayoutEffect(() => {
    if (!focus.id) {
      last.current = null;
      return;
    }
    const element = ref.current;
    if (last.current === focus || active < 0 || !element?.clientHeight) return;
    if (large && !focus.reveal) virtual.scrollToIndex(active, { align: "auto" });
    const card = element.querySelector<HTMLElement>(
      '[data-row="' + CSS.escape(focus.id) + '"] [data-card]',
    );
    if (!card) return;
    last.current = focus;
    restore.current = undefined;
    if (focus.reveal) {
      const surface = card.closest<HTMLElement>(".ws-card") ?? card;
      const viewport = element.getBoundingClientRect();
      const bounds = surface.getBoundingClientRect();
      const header = element.querySelector<HTMLElement>(".ws-sticky, [data-sticky-section]");
      const top = viewport.top + (header?.getBoundingClientRect().height ?? 0);
      if (bounds.top < top || bounds.bottom > viewport.bottom) {
        if (large) virtual.scrollToIndex(active, { align: "center" });
        else element.scrollTop += bounds.top < top ? bounds.top - top : bounds.bottom - viewport.bottom;
      }
      revealAnimation.current?.cancel();
      const glow = "inset 0 0 0 2px var(--terminal-pane-locate)";
      revealAnimation.current = surface.animate(
        [glow, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? glow : "none"]
          .map((boxShadow) => ({ boxShadow })),
        { id: "reveal-current-workspace", duration: 1500, easing: "ease-out" },
      );
      return;
    }
    if (!large) card.scrollIntoView({ block: "nearest" });
    card.focus({ preventScroll: true });
  }, [active, focus, large, virtual]);
  return (
    <div
      ref={ref}
      className="ws-scroll"
      onScroll={(event) => {
        const el = event.currentTarget;
        if (!el.clientHeight) return;
        if (!large) syncSticky();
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
                  data-sticky-section={pinned || undefined}
                  className={pinned ? "ws-sticky" : undefined}
                  style={
                    pinned
                      ? undefined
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
          : rows.map((row, index) => {
              const pinned = index === activeSticky;
              return (
                <div
                  data-row={row.key}
                  data-sticky-section={pinned || undefined}
                  className={pinned ? "ws-sticky" : undefined}
                  key={row.key}
                >
                  <SidebarRow row={row} render={render} />
                </div>
              );
            })}
      </div>
    </div>
  );
}
