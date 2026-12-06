// Compute the active tick after scrolling settles to avoid expensive, flickering position reports mid-scroll.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ChatRow } from "./chat-rows";
import {
  ALIGN_ARRIVED_PX,
  findActiveNativeChatRailItem,
  type NativeChatRailVirtualItem,
} from "./active-rail-item";
import {
  buildNativeChatRailItems,
  NATIVE_CHAT_RAIL_MAX_TICKS,
  nativeChatRailReplyPreview,
  nativeChatRailTickCapacity,
  type NativeChatRailItem,
} from "./rail-ticks";

export const NATIVE_CHAT_RAIL_IDLE_MS = 120;

/** Hide the rail in narrow panes where its preview would cover the transcript. */
export const NATIVE_CHAT_RAIL_MIN_WIDTH_PX = 512;

export type NativeChatMessageRailState = {
  items: readonly NativeChatRailItem[];
  /** More loaded prompts than the pane has ticks for: hovering the rail lists them instead of previewing one. */
  listMode: boolean;
  /** Ticks the list pane's height allows; longer threads are sampled down to this. */
  maxTicks: number;
  activeId: string | null;
  /** Light a tick now, ahead of the scroll that is taking the reader to it. */
  onActivate: (id: string) => void;
  visible: boolean;
  previewId: string | null;
  focusId: string | null;
  /** Keep the focused item's tick mounted so arrow keys can reach unsampled messages. */
  onFocusItem: (id: string | null) => void;
  /** Reply to the previewed turn; empty without a reply. */
  previewReply: string;
  onPreview: (id: string | null) => void;
};

export function useNativeChatMessageRail({
  scrollRef,
  rows,
  getVirtualItems,
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  rows: readonly ChatRow[];
  /** Returns visible/measured row offsets in scrollTop's coordinate space when scroll settles. */
  getVirtualItems: () => readonly NativeChatRailVirtualItem[];
}): NativeChatMessageRailState {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [wideEnough, setWideEnough] = useState(false);
  const [maxTicks, setMaxTicks] = useState(NATIVE_CHAT_RAIL_MAX_TICKS);

  const previousItemsRef = useRef<readonly NativeChatRailItem[]>([]);
  const items = useMemo(
    () => buildNativeChatRailItems(rows, previousItemsRef.current),
    [rows]
  );
  useEffect(() => {
    previousItemsRef.current = items;
  }, [items]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const getVirtualItemsRef = useRef(getVirtualItems);
  getVirtualItemsRef.current = getVirtualItems;

  // Keep a clicked tick lit at its settled row offset; clamped jumps cannot place the row at the fold.
  const clickedRef = useRef<{ id: string; offset: number | null } | null>(null);

  const readActiveId = useCallback(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    const virtualItems = getVirtualItemsRef.current();
    const clicked = clickedRef.current;
    if (clicked !== null) {
      const top = element.scrollTop;
      const slot = itemsRef.current.find((item) => item.id === clicked.id)?.slot;
      const row = slot !== undefined ? virtualItems.find((item) => item.index === slot) : undefined;
      if (row && row.end > top && row.start < top + element.clientHeight) {
        if (clicked.offset === null) {
          clicked.offset = row.start - top;
        }
        if (Math.abs(row.start - top - clicked.offset) <= ALIGN_ARRIVED_PX) {
          return;
        }
      }
      clickedRef.current = null;
    }
    setActiveId((previous) =>
      findActiveNativeChatRailItem({
        ticks: itemsRef.current,
        virtualItems,
        scrollTop: element.scrollTop,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
        previousActiveId: previous,
      })
    );
  }, [scrollRef]);

  const idleTimerRef = useRef<number | null>(null);
  const scheduleRead = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null;
      readActiveId();
    }, NATIVE_CHAT_RAIL_IDLE_MS);
  }, [readActiveId]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    scheduleRead();
    element.addEventListener("scroll", scheduleRead, { passive: true });
    return () => {
      element.removeEventListener("scroll", scheduleRead);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [scheduleRead, scrollRef]);

  // Prompt changes need a read without waiting for scroll; in-flight jumps wait until settled.
  useEffect(() => {
    if (clickedRef.current?.offset !== null) {
      readActiveId();
    }
  }, [items, readActiveId]);

  // Measure before paint because rail-dependent padding would otherwise shift transcript text.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    const measure = (): void => {
      setWideEnough(element.clientWidth >= NATIVE_CHAT_RAIL_MIN_WIDTH_PX);
      setMaxTicks(nativeChatRailTickCapacity(element.clientHeight));
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      try {
        flushSync(measure);
      } catch {
        measure();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRef]);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);

  // Jumps that do not move the view fire no scroll event; schedule their landing read here.
  const onActivate = useCallback(
    (id: string) => {
      clickedRef.current = { id, offset: null };
      setActiveId(id);
      scheduleRead();
    },
    [scheduleRead]
  );

  const previewReply = useMemo(() => {
    if (previewId === null) return "";
    const item = items.find((candidate) => candidate.id === previewId);
    return item ? nativeChatRailReplyPreview(rows, item.slot) : "";
  }, [items, previewId, rows]);

  return useMemo(
    () => ({
      items,
      listMode: items.length > maxTicks,
      maxTicks,
      activeId,
      onActivate,
      visible: wideEnough && items.length > 0,
      previewId,
      previewReply,
      onPreview: setPreviewId,
      focusId,
      onFocusItem: setFocusId,
    }),
    [items, maxTicks, activeId, onActivate, wideEnough, previewId, previewReply, focusId]
  );
}
