import { memo, useMemo, useRef, useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { useVirtualizer, elementScroll, type Range } from "@tanstack/react-virtual";
import { extractPinnedVirtualRange } from "../../../shared/lib/list-interaction/pinned-virtual-range";
import type { Row } from "../model/sidebar-rows";

const SidebarRow = memo(function SidebarRow({ row, render }: { row: Row; render: (row: Row) => ReactNode }) {
  return render(row);
});

let savedAnchor: { key: string; offset: number } | undefined;

const projectToggle = ".ws-project-title[aria-expanded], .ws-project-agents .ws-agents-toggle";
const rowHeight = { workspace: 32, project: 38, session: 30, permissions: 76, "section-header": 32, empty: 24 };

function isStickyRow(row: Row) {
  return row.type === "section-header" || row.type === "project";
}

export function SidebarViewport({
  rows,
  focus,
  render,
  filtered = false,
  permissionKey = "",
}: {
  rows: Row[];
  focus: { id: string; reveal?: boolean };
  render: (row: Row) => ReactNode;
  filtered?: boolean;
  permissionKey?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const restore = useRef(filtered ? undefined : savedAnchor);
  const previousFilter = useRef(filtered);
  const previousPermissions = useRef(permissionKey);
  const toggled = useRef<string | null>(null);
  const revealAnimation = useRef<Animation | null>(null);
  const scrollTarget = useRef<number | null>(null);
  const sticky = useRef(-1);
  const large = rows.length > 50;
  const headerAt = useMemo(() => {
    let header = -1;
    return rows.map((row, i) => {
      if (isStickyRow(row)) header = i;
      return header;
    });
  }, [rows]);
  const [activeSticky, setActiveSticky] = useState(() => headerAt[0] ?? -1);
  const syncSticky = useCallback(() => {
    const el = ref.current;
    if (!el?.clientHeight || !el.firstElementChild) {
      setActiveSticky(headerAt[0] ?? -1);
      return;
    }
    const top = el.getBoundingClientRect().top;
    let current = -1;
    const children = el.firstElementChild.children;
    for (let index = 0; index < headerAt.length; index++) {
      if (headerAt[index] !== index) continue;
      const rowEl = children.item(index);
      if (!rowEl) continue;
      if (rowEl.getBoundingClientRect().top - top <= 0.5) current = index;
      else break;
    }
    setActiveSticky((previous) => (previous === current ? previous : current));
  }, [headerAt]);
  const active = useMemo(() => focus.id ? rows.findIndex((r) => r.key === focus.id) : -1, [focus.id, rows]);
  const virtual = useVirtualizer({
    enabled: large,
    count: rows.length,
    scrollToFn(offset, options, instance) {
      scrollTarget.current = offset + (options.adjustments ?? 0);
      elementScroll(offset, options, instance);
    },
    getScrollElement: () => ref.current,
    getItemKey: useCallback((i: number) => rows[i].key, [rows]),
    estimateSize: (i) => {
      const row = rows[i];
      if (row.type === "project" && row.agentThreads) return rowHeight.project + rowHeight.session;
      return row.type === "session" && row.branch ? 45 : rowHeight[row.type];
    },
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
        sticky.current = headerAt[range.startIndex] ?? -1;
        return extractPinnedVirtualRange(range, [active, sticky.current]);
      },
      [headerAt, active],
    ),
    overscan: 10,
    scrollPaddingStart: 0,
  });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !element.clientHeight) return;
    const permissionsChanged = permissionKey !== previousPermissions.current;
    previousPermissions.current = permissionKey;
    if (previousFilter.current !== filtered) {
      previousFilter.current = filtered;
      restore.current = filtered ? undefined : savedAnchor;
      if (!restore.current) {
        element.scrollTop = 0;
        if (large) virtual.scrollToOffset(0);
      }
    }
    if (toggled.current) {
      const key = toggled.current;
      toggled.current = null;
      const index = rows.findIndex((row) => row.key === key);
      if (index >= 0) {
        if (large) virtual.scrollToIndex(index, { align: "start" });
        else {
          const row = element.querySelector<HTMLElement>('[data-row="' + CSS.escape(key) + '"]');
          if (row) element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top;
        }
        if (!filtered) savedAnchor = { key, offset: 0 };
      }
      return;
    }
    const anchor = restore.current ?? (permissionsChanged && !filtered && element.scrollTop > 0 ? savedAnchor : undefined);
    if (!anchor) return;
    const index = rows.findIndex((row) => row.key === anchor.key);
    if (index < 0) return;
    restore.current = undefined;
    if (large) {
      const offset = virtual.getOffsetForIndex(index, "start");
      if (offset) virtual.scrollToOffset(offset[0] + anchor.offset);
    } else {
      const row = element.querySelector<HTMLElement>('[data-row="' + CSS.escape(anchor.key) + '"]');
      if (row) {
        const delta = row.getBoundingClientRect().top - element.getBoundingClientRect().top + anchor.offset;
        element.scrollTop = Math.round(element.scrollTop + delta);
      }
    }
  }, [filtered, large, rows, virtual, permissionKey]);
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
    const card = element.querySelector<HTMLElement>(
      '[data-row="' + CSS.escape(focus.id) + '"] :is([data-card], [data-sidebar-chat], .ws-project-title)',
    );
    if (!card) return;
    last.current = focus;
    restore.current = undefined;
    const surface = card.closest<HTMLElement>(".ws-card") ?? card;
    const viewport = element.getBoundingClientRect();
    const bounds = surface.getBoundingClientRect();
    const header = element.querySelector<HTMLElement>("[data-sticky-section]");
    const inset = header && !header.contains(card) ? header.getBoundingClientRect().height : 0;
    const top = viewport.top + inset;
    if (bounds.top < top || bounds.bottom > viewport.bottom) {
      if (large && focus.reveal) virtual.scrollToIndex(active, { align: "center" });
      else element.scrollTop += bounds.top < top
        ? Math.floor(bounds.top - top)
        : Math.ceil(bounds.bottom - viewport.bottom);
    }
    if (focus.reveal) {
      revealAnimation.current?.cancel();
      const glow = "inset 0 0 0 2px var(--terminal-pane-locate)";
      revealAnimation.current = surface.animate(
        [glow, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? glow : "none"]
          .map((boxShadow) => ({ boxShadow })),
        { id: "reveal-current-workspace", duration: 1500, easing: "ease-out" },
      );
      return;
    }
    card.focus({ preventScroll: true });
  }, [active, focus, large, virtual]);
  return (
    <div
      ref={ref}
      className="ws-scroll scrollbar-sleek"
      onClickCapture={(event) => {
        const title = (event.target as Element).closest(projectToggle);
        const row = title?.closest<HTMLElement>("[data-sticky-section]");
        if (row) toggled.current = row.dataset.row ?? null;
      }}
      onKeyDownCapture={(event) => {
        const title = (event.target as Element).closest(projectToggle);
        if (!title || event.key !== (title.getAttribute("aria-expanded") === "true" ? "ArrowLeft" : "ArrowRight")) return;
        toggled.current = title.closest<HTMLElement>("[data-sticky-section]")?.dataset.row ?? null;
      }}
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
        if (filtered) return;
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
