import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { ChatRow } from "./chat-rows";
import { findActiveNativeChatRailItem, type NativeChatRailVirtualItem } from "./active-rail-item";
import {
  buildNativeChatRailItems, NATIVE_CHAT_RAIL_MAX_TICKS, nativeChatRailReplyPreview, nativeChatRailTickCapacity,
  type NativeChatRailItem,
} from "./rail-ticks";

const MIN_WIDTH = 512;
export const NATIVE_CHAT_RAIL_IDLE_MS = 120;

export function useNativeChatMessageRail({ scrollRef, rows, getVirtualItems }: {
  scrollRef: RefObject<HTMLDivElement | null>;
  rows: readonly ChatRow[];
  getVirtualItems: () => readonly NativeChatRailVirtualItem[];
}) {
  const known = useRef<readonly NativeChatRailItem[]>([]);
  const items = useMemo(() => buildNativeChatRailItems(rows, known.current), [rows]);
  const readRows = useRef(getVirtualItems);
  useLayoutEffect(() => {
    known.current = items;
    readRows.current = getVirtualItems;
  });

  const [pane, setPane] = useState({ wide: false, ticks: NATIVE_CHAT_RAIL_MAX_TICKS });
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const read = () => ({ wide: scroller.clientWidth >= MIN_WIDTH, ticks: nativeChatRailTickCapacity(scroller.clientHeight) });
    const same = (a: typeof pane, b: typeof pane) => a.wide === b.wide && a.ticks === b.ticks;
    let current = read();
    setPane(current);
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(() => {
      const next = read();
      if (same(next, current)) return;
      current = next;
      flushSync(() => setPane(next));
    });
    sizes.observe(scroller);
    return () => sizes.disconnect();
  }, [scrollRef]);

  const [activeId, setActiveId] = useState<string | null>(null);
  const jump = useRef<{ id: string; top?: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const settle = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const { scrollTop, clientHeight, scrollHeight } = scroller;
    const virtualItems = readRows.current();
    if (jump.current) {
      const slot = known.current.find((item) => item.id === jump.current!.id)?.slot;
      const target = virtualItems.find((row) => row.index === slot);
      const top = target && target.end > scrollTop && target.start < scrollTop + clientHeight ? target.start - scrollTop : null;
      if (top !== null && Math.abs(top - (jump.current.top ??= top)) <= 2) return;
      jump.current = null;
    }
    setActiveId((previousActiveId) =>
      findActiveNativeChatRailItem({ ticks: known.current, virtualItems, scrollTop, clientHeight, scrollHeight, previousActiveId }));
  }, [scrollRef]);
  const settleSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(settle, NATIVE_CHAT_RAIL_IDLE_MS);
  }, [settle]);

  const visible = pane.wide && items.length > 0;
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!visible || !scroller) return;
    scroller.addEventListener("scroll", settleSoon, { passive: true });
    settleSoon();
    return () => {
      scroller.removeEventListener("scroll", settleSoon);
      clearTimeout(timer.current);
    };
  }, [visible, scrollRef, settleSoon]);
  useEffect(() => {
    if (visible && (!jump.current || jump.current.top !== undefined)) settle();
  }, [visible, items, settle]);

  const onActivate = useCallback((id: string) => {
    jump.current = { id };
    setActiveId(id);
    settleSoon();
  }, [settleSoon]);

  const [previewId, onPreview] = useState<string | null>(null);
  const [focusId, onFocusItem] = useState<string | null>(null);
  const previewReply = useMemo(() => {
    const previewed = items.find((item) => item.id === previewId);
    return previewed ? nativeChatRailReplyPreview(rows, previewed.slot) : "";
  }, [items, rows, previewId]);

  return useMemo(
    () => ({
      items, visible, activeId, onActivate, previewId, onPreview, previewReply, focusId, onFocusItem,
      maxTicks: pane.ticks,
      listMode: items.length > pane.ticks,
    }),
    [items, visible, activeId, onActivate, previewId, previewReply, focusId, pane.ticks],
  );
}

export type NativeChatMessageRailState = ReturnType<typeof useNativeChatMessageRail>;
