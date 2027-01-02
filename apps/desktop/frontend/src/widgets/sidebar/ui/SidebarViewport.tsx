import { MovingPill } from "../../../shared/ui/moving-pill";
import { useSidebarMotion } from "./sidebar-motion";
import { memo, useMemo, useRef, useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { useVirtualizer, elementScroll, type Range } from "@tanstack/react-virtual";
import { withPinned } from "../../../shared/lib/virtual-list";
import type { Row } from "../model/sidebar-rows";
import type { UnifiedSidebarRow } from "../model/unified-sidebar-list";

export type ViewRow = Row | UnifiedSidebarRow;
const keyOf = (row: ViewRow) => row.type === "project-row" ? row.row.key : row.key;

const SidebarRow = memo(function SidebarRow({ row, render }: { row: ViewRow; render: (row: ViewRow) => ReactNode }) {
  return render(row);
});

let savedAnchor: { key: string; offset: number; top?: number; index?: number } | undefined;

const projectToggle = ".ws-project-title[aria-expanded]";
const rowHeight = { workspace: 32, project: 32, "found-worktrees": 32, "project-agents": 32, session: 32, permissions: 76, "section-header": 32, empty: 24 };
function sessionWorkspace(row?: ViewRow) {
  if (row?.type === "project-row") row = row.row;
  return row?.type === "session" || row?.type === "project-agents" ? row.workspace.id : undefined;
}

function isWorkspaceEnd(rows: ViewRow[], index: number) {
  const id = sessionWorkspace(rows[index]);
  return !!id && id !== sessionWorkspace(rows[index + 1]);
}

function isStickyRow(row: ViewRow) {
  if (row.type === "project-row") return row.row.type === "section-header" || row.row.type === "project";
  return row.type === "project" || row.type === "section-header" || row.type.endsWith("-heading");
}

export function SidebarViewport({
  rows,
  selectedKey,
  dragSourceKeys,
  focus,
  render,
  filtered = false,
  permissionKey = "",
}: {
  rows: ViewRow[];
  selectedKey?: string;
  dragSourceKeys?: ReadonlySet<string>;
  focus: { id: string; reveal?: boolean };
  render: (row: ViewRow) => ReactNode;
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
  const large = rows.length > 50;
  const headerAt = useMemo(() => {
    let header = -1;
    return rows.map((row, i) => {
      if (isStickyRow(row)) header = i;
      return header;
    });
  }, [rows]);
  const [sticky, setSticky] = useState(-1);
  const projectHeading = rows.findIndex(row => row.type === "projects-heading");
  const pinProjects = large && projectHeading >= 0 && rows[sticky]?.type === "project-row";
  const active = useMemo(() => focus.id ? rows.findIndex((r) => keyOf(r) === focus.id) : -1, [focus.id, rows]);
  const virtual = useVirtualizer({
    enabled: large,
    useAnimationFrameWithResizeObserver: true,
    count: rows.length,
    scrollToFn(offset, options, instance) {
      scrollTarget.current = offset + (options.adjustments ?? 0);
      elementScroll(offset, options, instance);
    },
    getScrollElement: () => ref.current,
    getItemKey: useCallback((i: number) => keyOf(rows[i]), [rows]),
    estimateSize: (i) => {
      const wrapper = rows[i];
      const row = wrapper.type === "project-row" ? wrapper.row : wrapper;
      if (row.type === "waiting") return 50;
      if (row.type === "task-heading" || row.type === "projects-heading" || row.type === "chats-heading") return 36;
      if (row.type === "task") return 38;
      if (row.type === "projectless") return 32 + (row.item.header ? 28 : 0) + (row.item.evidence ? 16 : 0);
      if (row.type === "more") return 28;
      if (row.type === "empty-section") return 24;
      const toggle = row.type === "project-agents" && row.threads.length > 1 ? 28 : 0;
      if (row.type === "project-agents" && row.threads.length && row.workspace.isMain && !row.workspace.review) return toggle + 2;
      const height = row.type === "section-header" && row.group ? 28 : rowHeight[row.type];
      return height + toggle;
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
      (range: Range) => withPinned(range, [active, projectHeading, headerAt[range.startIndex]]),
      [headerAt, active, projectHeading],
    ),
    overscan: 10,
    scrollPaddingStart: 0,
  });
  const virtualRows = large ? virtual.getVirtualItems() : undefined;
  const syncSticky = useCallback(() => {
    const el = ref.current;
    if (!el?.clientHeight || !el.firstElementChild) return;
    const children = el.firstElementChild.children;
    let current = large && virtual.range ? headerAt[virtual.range.startIndex] : -1;
    if (!large) {
      const top = el.getBoundingClientRect().top;
      for (let index = 0; index < headerAt.length; index++) {
        if (headerAt[index] !== index) continue;
        if (children[index].getBoundingClientRect().top - top <= 0.5) current = index;
        else break;
      }
    }
    setSticky(current);
  }, [headerAt, large, virtual]);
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
      const index = rows.findIndex((row) => keyOf(row) === key);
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
    const index = rows.findIndex((row) => keyOf(row) === anchor.key);
    if (index < 0) return;
    restore.current = undefined;
    if (large) {
      if (anchor.top !== undefined && anchor.index === index && !permissionsChanged) {
        virtual.scrollToOffset(anchor.top);
      } else {
        const offset = virtual.getOffsetForIndex(index, "start");
        if (offset) virtual.scrollToOffset(offset[0] + anchor.offset);
      }
    } else {
      const row = element.querySelector<HTMLElement>('[data-row="' + CSS.escape(anchor.key) + '"]');
      if (row) {
        const delta = row.getBoundingClientRect().top - element.getBoundingClientRect().top + anchor.offset;
        element.scrollTop = Math.round(element.scrollTop + delta);
      }
    }
  }, [filtered, large, rows, virtual, permissionKey]);
  useLayoutEffect(syncSticky, [syncSticky, virtualRows]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el?.firstElementChild) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncSticky);
    });
    observer.observe(el);
    observer.observe(el.firstElementChild);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [syncSticky]);
  useLayoutEffect(() => () => revealAnimation.current?.cancel(), []);
  const lastSelection = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!selectedKey) {
      lastSelection.current = undefined;
      return;
    }
    if (lastSelection.current === selectedKey || filtered) return;
    const index = rows.findIndex(row => keyOf(row) === selectedKey);
    if (index < 0) return;
    lastSelection.current = selectedKey;
    if (large) virtual.scrollToIndex(index, { align: "auto" });
    else ref.current?.querySelector('[data-row="' + CSS.escape(selectedKey) + '"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selectedKey, rows, filtered, large, virtual]);
  const last = useRef<typeof focus | null>(null);
  useLayoutEffect(() => {
    if (!focus.id) {
      last.current = null;
      return;
    }
    const element = ref.current;
    if (last.current === focus || active < 0 || !element?.clientHeight) return;
    const card = element.querySelector<HTMLElement>(
      '[data-row="' + CSS.escape(focus.id) + '"] :is([data-card], [data-sidebar-chat], .ws-project-title, .ws-branch-heading, .ws-task-row > button, .projectless-row > button, .ws-waiting-main, .ws-list-more)',
    );
    if (!card) return;
    last.current = focus;
    restore.current = undefined;
    const surface = card.closest<HTMLElement>(".ws-card") ?? card;
    const viewport = element.getBoundingClientRect();
    const bounds = surface.getBoundingClientRect();
    const header = element.querySelector<HTMLElement>("[data-sticky-section]");
    const top = header && !header.contains(card)
      ? Math.max(viewport.top, header.getBoundingClientRect().bottom)
      : viewport.top;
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
  }, [active, focus, large, virtual, virtualRows]);
  const motionDisabled = filtered || !!dragSourceKeys?.size;
  useSidebarMotion(ref, rows, motionDisabled);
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
        syncSticky();
        const offset = el.scrollTop;
        const target = scrollTarget.current;
        scrollTarget.current = null;
        if (target !== null && Math.abs(offset - Math.min(target, el.scrollHeight - el.clientHeight)) < 2)
          return;
        restore.current = undefined;
        if (filtered) return;
        if (large) {
          if (savedAnchor?.top !== undefined && document.activeElement?.closest(".ws-filter-menu")) {
            virtual.scrollToOffset(savedAnchor.top);
            return;
          }
          const row = virtual.getVirtualItemForOffset(offset);
          if (row) savedAnchor = { key: String(row.key), offset: offset - row.start, top: offset, index: row.index };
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
      <div className="pill-host" style={large ? { height: virtual.getTotalSize() } : undefined}>
        {virtualRows
          ? virtualRows.map((item) => {
              const row = rows[item.index];
              const rowKey = keyOf(row);
              const projectRow = row.type === "project-row" ? row.row : undefined;
              const parent = pinProjects && item.index === projectHeading;
              const pinned = item.index === sticky || parent;
              return (
                <div
                  key={item.key}
                  ref={virtual.measureElement}
                  data-index={item.index}
                  data-row={rowKey}
                  data-grouped={projectRow?.grouped || undefined}
                  data-project-drag-source={dragSourceKeys?.has(rowKey) || undefined}
                  data-workspace-end={isWorkspaceEnd(rows, item.index) || undefined}
                  data-sticky-section={item.index === sticky || undefined}
                  data-sticky-parent={parent || undefined}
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
              const pinned = index === sticky;
              return (
                <div
                  data-row={keyOf(row)}
                  data-grouped={row.type === "project-row" ? row.row.grouped || undefined : undefined}
                  data-project-drag-source={dragSourceKeys?.has(keyOf(row)) || undefined}
                  data-workspace-end={isWorkspaceEnd(rows, index) || undefined}
                  data-sticky-section={pinned || undefined}
                  className={pinned ? "ws-sticky" : undefined}
                  key={keyOf(row)}
                >
                  <SidebarRow row={row} render={render} />
                </div>
              );
            })}
        <MovingPill
          selector=".ws-project[data-selected], .ws-chat-row[data-current], .ws-task-row[data-current], .projectless-row[data-current], .ws-card[data-worktree-card-active], .ws-branch-heading[aria-current=true]"
          watch="data-current data-selected data-worktree-card-active aria-current"
          disabled={motionDisabled}
        />
      </div>
    </div>
  );
}
