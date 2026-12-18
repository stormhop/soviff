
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

export const NATIVE_CHAT_RAIL_MIN_WIDTH_PX = 512;

export type NativeChatMessageRailState = {
  items: readonly NativeChatRailItem[];
  listMode: boolean;
  maxTicks: number;
  activeId: string | null;
  onActivate: (id: string) => void;
  visible: boolean;
  previewId: string | null;
  focusId: string | null;
  onFocusItem: (id: string | null) => void;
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

  const visible = wideEnough && items.length > 0;
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !visible) return;
    scheduleRead();
    element.addEventListener("scroll", scheduleRead, { passive: true });
    return () => {
      element.removeEventListener("scroll", scheduleRead);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [scheduleRead, scrollRef, visible]);

  useEffect(() => {
    if (visible && clickedRef.current?.offset !== null) {
      readActiveId();
    }
  }, [visible, items, readActiveId]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    let wide: boolean | undefined;
    let capacity: number | undefined;
    const measure = (sync: boolean) => {
      const nextWide = element.clientWidth >= NATIVE_CHAT_RAIL_MIN_WIDTH_PX;
      const nextCapacity = nativeChatRailTickCapacity(element.clientHeight);
      if (wide === nextWide && (!nextWide || capacity === nextCapacity)) return;
      wide = nextWide;
      capacity = nextCapacity;
      const update = () => {
        setWideEnough(nextWide);
        setMaxTicks(nextCapacity);
      };
      if (sync) flushSync(update);
      else update();
    };
    measure(false);
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => measure(true));
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRef]);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);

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
      visible,
      previewId,
      previewReply,
      onPreview: setPreviewId,
      focusId,
      onFocusItem: setFocusId,
    }),
    [items, maxTicks, activeId, onActivate, visible, previewId, previewReply, focusId]
  );
}
