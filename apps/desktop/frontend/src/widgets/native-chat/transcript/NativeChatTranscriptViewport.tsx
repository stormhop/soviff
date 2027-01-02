import { ChevronDown, ChevronUp, X } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { msg } from "../../../shared/i18n/use-translate";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { NativeChatTranscriptColumn } from "./NativeChatTranscriptColumn";
import { NativeChatMessageRail } from "./NativeChatMessageRail";
import { NativeChatJumpToLatest } from "./NativeChatJumpToLatest";
import { NativeChatDividerRow } from "./NativeChatDividerRow";
import {
  chatPageOffsets,
  loadChatPages,
  loadEarlierChat,
} from "../../../entities/session/model/threads-store";
import { chatMatchRange, useChatFind } from "./lib/use-chat-find";
import {
  defaultRangeExtractor,
  measureElement,
  useVirtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { chatRowGap, estimateChatRow, type ChatRow } from "./lib/chat-rows";
import { NATIVE_CHAT_FOLLOW_REARM_PX, scrollOffsetOfElement } from "./lib/active-rail-item";
import { useNativeChatMessageRail } from "./lib/use-native-chat-message-rail";
import { shouldAdjustTranscriptScroll } from "./lib/scroll-adjust";
import { glideAllowed, glideStep } from "./lib/follow-glide";
import type { NativeChatRailItem } from "./lib/rail-ticks";
import { trackTranscriptWidth } from "../../../shared/lib/pane-size";
import { holdWidthWhileResizing } from "../../../shared/lib/resize-hold";

function distanceToEnd(el: HTMLElement) {
  return el.scrollHeight - el.clientHeight - el.scrollTop;
}

const GLIDE_TAIL_MS = 700;
const RESIZE_SETTLE_MS = 150;
const MAX_SLACK_PX = 48;

function followEnd(el: HTMLElement) {
  if (Math.abs(distanceToEnd(el)) > 0.5) el.scrollTop = el.scrollHeight;
  return distanceToEnd(el) <= NATIVE_CHAT_FOLLOW_REARM_PX;
}

type ViewportState = {
  fontSize: number;
  sizes: VirtualItem[];
  position: number;
  folds?: Record<string, boolean>;
  key?: string;
  offset: number;
  follow: boolean;
  query: string;
};
const retained = new Map<string, ViewportState>();

export function retainedFolds(threadId?: string) {
  return retained.get(threadId ?? "")?.folds ?? {};
}

function revealMatch(range: Range, viewport: HTMLElement) {
  let el = range.startContainer.parentElement;
  while (el && viewport.contains(el)) {
    if (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) {
      const match = range.getBoundingClientRect();
      const bounds = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const inset = el === viewport ? 48 : 0;
      if (
        (style.overflowY === "auto" || style.overflowY === "scroll") &&
        (match.top < bounds.top + inset || match.bottom > bounds.bottom)
      )
        el.scrollTop +=
          match.top - bounds.top - (el.clientHeight + inset - match.height) / 2;
      if (
        (style.overflowX === "auto" || style.overflowX === "scroll") &&
        (match.left < bounds.left || match.right > bounds.right)
      )
        el.scrollLeft +=
          match.left - bounds.left - (el.clientWidth - match.width) / 2;
    }
    el = el.parentElement;
  }
}

export type RowActions = {
  searching: boolean;
  expandedGroup?: string;
  scrollToTop: () => void;
};

const TranscriptItem = memo(function TranscriptItem({
  index,
  sourceIndex,
  searching,
  expandedGroup,
  jump,
  render,
}: {
  index: number;
  sourceIndex: number;
  searching: boolean;
  expandedGroup?: string;
  jump: (index: number, align: "start") => void;
  render: (index: number, actions: RowActions) => ReactNode;
}) {
  const scrollToTop = useCallback(() => jump(index, "start"), [jump, index]);
  return render(sourceIndex, { searching, expandedGroup, scrollToTop });
});

export function NativeChatTranscriptViewport({
  threadId,
  folds,
  rows: allRows,
  gap,
  hasEarlier,
  revealMessage,
  followLatestKey,
  running,
  render,
  children,
}: {
  threadId: string;
  folds?: Record<string, boolean>;
  rows: ChatRow[];
  gap?: string;
  hasEarlier?: boolean;
  revealMessage?: Ref<(id: string) => void>;
  followLatestKey?: string;
  running: boolean;
  render: (index: number, actions: RowActions) => ReactNode;
  children?: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const listWrap = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const targetAlign = useRef<"start" | "center">("center");
  const saved = useRef(retained.get(threadId));
  const fontSize = useSettingsStore((s) => s.settings.chatFontSize);
  const measuredFontSize = useRef(fontSize);
  const find = useChatFind(
    scroll,
    threadId,
    allRows,
    running,
    saved.current?.query,
  );
  const expandedGroup = find.selected?.groupId;
  const rows = useMemo(
    () =>
      allRows.flatMap((row, index) =>
        row.groupId && !folds?.[row.groupId] && row.groupId !== expandedGroup
          ? []
          : [{ ...row, index }],
      ),
    [allRows, folds, expandedGroup],
  );
  const boundary = gap ? allRows.findIndex((r) => r.key === gap) : -1;
  const gapIndex =
    boundary >= 0 ? rows.findIndex((row) => row.index >= boundary) : -1;
  const currentQuery = useRef(find.query);
  currentQuery.current = find.query;
  const currentFolds = useRef(folds);
  currentFolds.current = folds;
  const follow = useRef(saved.current?.follow ?? true);
  const expanding = useRef<Element | null>(null);
  const oldTail = useRef(rows.at(-1)?.key);
  const [unreadKey, setUnreadKey] = useState("");
  useEffect(() => {
    const tail = rows.at(-1)?.key;
    if (
      tail &&
      oldTail.current &&
      tail !== oldTail.current &&
      !follow.current &&
      !unreadKey
    ) {
      const before = rows.findIndex((r) => r.key === oldTail.current);
      if (before >= 0 && rows[before + 1]) setUnreadKey(rows[before + 1].key);
    }
    oldTail.current = tail;
  }, [rows, unreadKey]);
  const unread = useMemo(
    () => (unreadKey ? rows.findIndex((r) => r.key === unreadKey) : -1),
    [rows, unreadKey],
  );
  const [away, showJump] = useState(false);
  const showingJump = useRef(false);
  const setAway = useCallback((value: boolean) => {
    if (showingJump.current === value) return;
    showingJump.current = value;
    showJump(value);
  }, []);
  const content = useRef<HTMLDivElement>(null);
  const lastTop = useRef(0);
  const gliding = useRef(0);
  const streamed = useRef(running);
  useLayoutEffect(() => {
    if (running) {
      streamed.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      streamed.current = false;
    }, GLIDE_TAIL_MS);
    return () => window.clearTimeout(timer);
  }, [running]);
  const scrollbarPointer = useRef(false);
  const touchY = useRef<number | undefined>(undefined);
  const [targetKey, setTargetKey] = useState<string>();
  const leavingEnd = useRef(false);
  const lastSend = useRef(followLatestKey);
  useLayoutEffect(() => {
    if (!followLatestKey || lastSend.current === followLatestKey) return;
    lastSend.current = followLatestKey;
    leavingEnd.current = false;
    follow.current = true;
    setUnreadKey("");
    expanding.current = null;
    setTargetKey(undefined);
    const el = scroll.current;
    if (el) {
      setAway(!followEnd(el));
      lastTop.current = el.scrollTop;
    }
  }, [followLatestKey]);
  const target = useMemo(
    () => (targetKey ? rows.findIndex((r) => r.key === targetKey) : -1),
    [rows, targetKey],
  );
  const keyAt = useRef(rows);
  keyAt.current = rows;
  const estimates = useRef(
    new Map<
      string,
      {
        text: string;
        width: number;
        images?: number;
        kind: string;
        height: number;
      }
    >(),
  );
  useEffect(() => {
    if (estimates.current.size <= rows.length + 200) return;
    const keys = new Set(rows.map((row) => row.key));
    for (const key of estimates.current.keys()) {
      if (!keys.has(key)) estimates.current.delete(key);
    }
  }, [rows]);
  const selected = find.selected
    ? rows.findIndex((r) => r.key === find.selected?.key)
    : -1;
  const occurrence = find.selected?.occurrence;
  const getItemKey = useCallback((i: number) => rows[i].key, [rows]);
  const overscan = useMemo(
    () => rows.length <= 50 && rows.every(row => row.text.length <= 120) ? rows.length : 6,
    [rows],
  );
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => holdWidthWhileResizing(scroll.current, frame.current), []);
  useLayoutEffect(() => trackTranscriptWidth(scroll.current, frame.current), []);
  const list = useVirtualizer({
    useFlushSync: false,
    initialRect: { width: 640, height: 1 },
    initialMeasurementsCache: saved.current?.fontSize === fontSize ? saved.current.sizes : undefined,
    initialOffset: saved.current?.position ?? 0,
    measureElement: (el, entry, instance) =>
      el.getClientRects().length
        ? measureElement(el, entry, instance)
        : instance.itemSizeCache.get(
            rows[Number(el.getAttribute("data-index"))]?.key,
          ) || 24,
    count: rows.length,
    getScrollElement: () => scroll.current,
    getItemKey,
    estimateSize: (i) => {
      const row = rows[i],
        width = stack.current?.clientWidth || 640;
      const prev = estimates.current.get(row.key);
      if (
        prev &&
        prev.kind === row.kind &&
        prev.text === row.text &&
        prev.width === width &&
        prev.images === row.images
      )
        return prev.height + chatRowGap(rows[i - 1], row);
      const height = estimateChatRow(row, width, fontSize);
      estimates.current.set(row.key, {
        kind: row.kind,
        text: row.text,
        width,
        images: row.images,
        height,
      });
      return height + chatRowGap(rows[i - 1], row);
    },
    overscan,
    gap: 0,
    rangeExtractor: (range) =>
      Array.from(
        new Set([
          ...defaultRangeExtractor(range),
          unread,
          target,
          running ? rows.length - 1 : -1,
        ]),
      )
        .filter((i) => i >= 0 && i < rows.length)
        .sort((a, b) => a - b),
  });
  list.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) =>
    !follow.current && shouldAdjustTranscriptScroll(item, instance, scroll.current?.scrollTop);
  const getRailVirtualItems = useCallback(() => {
    const scrollEl = scroll.current;
    if (!scrollEl) return [];
    const margin = listWrap.current
      ? scrollOffsetOfElement(listWrap.current, scrollEl)
      : 0;
    return list.getVirtualItems().map((item) => ({
      index: item.index,
      start: item.start + margin,
      end: item.end + margin,
    }));
  }, [list]);
  const rail = useNativeChatMessageRail({
    scrollRef: scroll,
    rows,
    getVirtualItems: getRailVirtualItems,
  });
  const scrollRowTo = useCallback(
    (i: number, align: "start" | "center") => {
      const scrollEl = scroll.current;
      if (!scrollEl) return;
      if (align === "start") {
        const margin = listWrap.current
          ? scrollOffsetOfElement(listWrap.current, scrollEl)
          : 0;
        const offset = list.getOffsetForIndex(i, "start")?.[0];
        if (offset !== undefined) {
          scrollEl.scrollTop = i === 0 ? 0 : Math.max(0, offset + margin);
        } else {
          list.scrollToIndex(i, { align: "start" });
        }
      } else {
        list.scrollToIndex(i, { align: "center" });
      }
      lastTop.current = scrollEl.scrollTop;
      setAway(distanceToEnd(scrollEl) > NATIVE_CHAT_FOLLOW_REARM_PX);
    },
    [list],
  );
  const jump = useCallback(
    (i: number, align: "start" | "center" = "center") => {
      if (i < 0 || i >= keyAt.current.length) return;
      follow.current = false;
      targetAlign.current = align;
      setTargetKey(keyAt.current[i].key);
      scrollRowTo(i, align);
    },
    [scrollRowTo],
  );
  useImperativeHandle(
    revealMessage,
    () => (id: string) => {
      const index = rows.findIndex(
        (row) => row.key === id || row.sources?.includes(id),
      );
      if (index >= 0) jump(index, "start");
    },
    [rows, jump],
  );

  const handleRailSelect = useCallback(
    (item: NativeChatRailItem) => {
      rail.onActivate(item.id);
      jump(item.slot, "start");
    },
    [rail, jump],
  );
  useLayoutEffect(() => {
    if (target < 0 || !listWrap.current) return;
    const element = listWrap.current;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (element.clientWidth && !follow.current)
          scrollRowTo(target, targetAlign.current);
      });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [target, scrollRowTo]);
  useLayoutEffect(() => {
    const viewport = scroll.current;
    const wrap = listWrap.current;
    if (!viewport || !wrap) return;
    let width = wrap.clientWidth;
    let frame = 0;
    let pin: { node: HTMLElement; top: number } | undefined;
    const remember = () => {
      if (frame || follow.current || currentQuery.current || !viewport.clientHeight || wrap.clientWidth !== width) return;
      const top = viewport.getBoundingClientRect().top;
      for (const node of wrap.querySelectorAll<HTMLElement>(":scope > [data-index]")) {
        const offset = node.getBoundingClientRect().top - top;
        if (offset >= 0) {
          pin = { node, top: offset };
          return;
        }
      }
      pin = undefined;
    };
    const observer = new ResizeObserver(() => {
      if (!wrap.clientWidth || width === wrap.clientWidth) return;
      width = wrap.clientWidth;
      if (!pin || follow.current || currentQuery.current) return;
      const restore = () => {
        if (!pin || !pin.node.isConnected || follow.current || currentQuery.current) return;
        const top = pin.node.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
        viewport.scrollTop += top - pin.top;
      };
      cancelAnimationFrame(frame);
      restore();
      frame = requestAnimationFrame(() => {
        restore();
        frame = 0;
      });
    });
    observer.observe(wrap);
    let settle: number | undefined;
    const schedule = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(remember, 60);
    };
    const supportsScrollEnd = "onscrollend" in viewport;
    const event = supportsScrollEnd ? "scrollend" : "scroll";
    const handler = supportsScrollEnd ? remember : schedule;
    viewport.addEventListener(event, handler);
    remember();
    return () => {
      observer.disconnect();
      window.clearTimeout(settle);
      viewport.removeEventListener(event, handler);
      cancelAnimationFrame(frame);
    };
  }, [threadId]);
  const beforeFind = useRef<{ position: number; follow: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    if (find.open && !beforeFind.current) {
      beforeFind.current = { position: el.scrollTop, follow: follow.current };
    }
    if (
      selected < 0 &&
      beforeFind.current &&
      find.open &&
      find.settled &&
      targetAlign.current === "center" &&
      targetKey
    ) {
      const previous = beforeFind.current;
      follow.current = previous.follow;
      setTargetKey(undefined);
      el.scrollTop = previous.follow ? el.scrollHeight : previous.position;
      lastTop.current = el.scrollTop;
    }
    if (!find.open) {
      if (beforeFind.current && targetAlign.current === "center")
        setTargetKey(undefined);
      beforeFind.current = null;
    }
  }, [find.open, find.settled, selected, targetKey]);

  useEffect(() => {
    if (selected >= 0) jump(selected);
  }, [selected, occurrence, find.needle, jump]);

  const alignEnd = useRef<() => void>(undefined);
  const correctScroll = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !stack.current || !content.current) return;
    let pending = 0;
    let width = 0;
    let height = 0;
    let resizedAt = -RESIZE_SETTLE_MS;
    let painted = 0;
    let slack = 0;
    const setSlack = (value: number) => {
      if (value === slack) return;
      slack = value;
      if (content.current) content.current.style.paddingBottom = value ? `${value}px` : "";
    };
    const stopGlide = () => {
      cancelAnimationFrame(gliding.current);
      gliding.current = 0;
    };
    const glide = () => {
      if (gliding.current) return;
      let position = el.scrollTop;
      let previous = performance.now();
      const step = (time: number) => {
        gliding.current = 0;
        if (!follow.current || expanding.current || !el.clientHeight) return;
        if (Math.abs(el.scrollTop - position) > 1) position = el.scrollTop;
        const distance = el.scrollHeight - el.clientHeight - position;
        position += glideStep(distance, time - previous);
        previous = time;
        if (distance <= 1) followEnd(el);
        else {
          el.scrollTop = position;
          gliding.current = requestAnimationFrame(step);
        }
        painted = el.scrollTop;
        lastTop.current = painted;
      };
      gliding.current = requestAnimationFrame(step);
    };
    const pin = () => {
      const nextWidth = stack.current?.clientWidth ?? el.clientWidth;
      if (width && width !== nextWidth) resizedAt = performance.now();
      const resized = width !== nextWidth || height !== el.clientHeight || performance.now() - resizedAt < RESIZE_SETTLE_MS;
      width = nextWidth;
      height = el.clientHeight;
      if (!resized && streamed.current && !scrollbarPointer.current && glideAllowed()) {
        const clamped = el.scrollTop < painted;
        if (clamped) el.scrollTop = painted;
        const missing = Math.ceil(painted - el.scrollTop);
        if (missing > 0 && slack + missing <= MAX_SLACK_PX) {
          setSlack(slack + missing);
          el.scrollTop = painted;
        } else if (slack) setSlack(Math.max(0, slack - Math.floor(distanceToEnd(el))));
        const distance = distanceToEnd(el);
        if (distance < height * 0.75 && (clamped || distance > 0.5)) {
          glide();
          return true;
        }
      }
      stopGlide();
      if (resized) setSlack(0);
      const atEnd = followEnd(el);
      painted = el.scrollTop;
      return atEnd;
    };
    const align = () => {
      if (!el.clientHeight) return;
      const atEnd = follow.current && !expanding.current
        ? pin()
        : distanceToEnd(el) <= NATIVE_CHAT_FOLLOW_REARM_PX;
      if (atEnd) lastTop.current = el.scrollTop;
      if (!atEnd) leavingEnd.current = false;
      if ((atEnd && !leavingEnd.current) || expanding.current) follow.current = atEnd;
      setAway(!atEnd);
    };
    const sync = () => {
      if (pending) return;
      if (
        follow.current && el.scrollTop < lastTop.current - 1 &&
        distanceToEnd(el) > NATIVE_CHAT_FOLLOW_REARM_PX
      ) {
        pending = requestAnimationFrame(() => {
          pending = 0;
          align();
        });
        return;
      }
      align();
    };
    alignEnd.current = align;
    correctScroll.current = sync;
    if (saved.current && !follow.current) {
      if (saved.current.key) {
        const index = rows.findIndex((r) => r.key === saved.current?.key);
        if (index >= 0)
          el.scrollTop =
            (list.measurementsCache[index]?.start ?? 0) + saved.current.offset;
      } else if (saved.current.offset > 0) {
        el.scrollTop = saved.current.offset;
      }
    }
    const observer = new ResizeObserver(align);
    observer.observe(content.current);
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(pending);
      stopGlide();
      alignEnd.current = undefined;
      correctScroll.current = undefined;
      const position = el.clientHeight
        ? el.scrollTop
        : (list.scrollOffset ?? lastTop.current);
      const row = list.getVirtualItemForOffset(position);
      retained.delete(threadId);
      saved.current = {
        fontSize: measuredFontSize.current,
        sizes: list.takeSnapshot(),
        position,
        folds: currentFolds.current,
        key: row ? String(row.key) : undefined,
        offset: position - (row?.start || 0),
        follow: follow.current,
        query: currentQuery.current,
      };
      retained.set(threadId, saved.current);
      if (retained.size > 32) retained.delete(retained.keys().next().value!);
    };
  }, []);
  const anchor = useRef<{ key: string; offset: number; index?: number; top?: number; inset?: number } | null>(null);
  const holdAnchor = useCallback(() => {
    const el = scroll.current;
    const row = el && list.getVirtualItemForOffset(el.scrollTop);
    if (row)
      anchor.current = {
        key: String(row.key),
        offset: el.scrollTop - row.start,
        index: row.index,
        top: el.scrollTop,
        inset: chatRowGap(keyAt.current[row.index - 1], keyAt.current[row.index]) +
          (listWrap.current ? scrollOffsetOfElement(listWrap.current, el) : 0),
      };
    return row;
  }, [list]);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const update = () => {
      if (!anchor.current || anchor.current.index !== undefined) holdAnchor();
    };
    el.addEventListener("scroll", update, { passive: true });
    return () => el.removeEventListener("scroll", update);
  }, [holdAnchor]);
  const listInset = (index: number) =>
    chatRowGap(rows[index - 1], rows[index]) +
    (listWrap.current && scroll.current ? scrollOffsetOfElement(listWrap.current, scroll.current) : 0);
  const anchoredOffset = (moved: number) => {
    const el = scroll.current;
    const pin = anchor.current;
    if (!el || !pin || follow.current || find.needle || target >= 0) return;
    const index = rows.findIndex((row) => row.key === pin.key);
    if (index < 0 || index === pin.index) return;
    list.getTotalSize();
    const inset = listInset(index);
    return (list.measurementsCache[index]?.start ?? 0) + pin.offset + inset - (pin.inset ?? inset) + moved;
  };
  const placedRows = useRef(rows);
  const moved = useRef(0);
  if (placedRows.current !== rows) {
    placedRows.current = rows;
    const top = scroll.current?.scrollTop ?? 0;
    moved.current = top - (anchor.current?.top ?? top);
    const offset = anchoredOffset(moved.current);
    if (offset !== undefined) list.scrollOffset = Math.max(0, offset);
  }
  const totalSize = list.getTotalSize();
  useLayoutEffect(() => {
    if (follow.current && !expanding.current) alignEnd.current?.();
  }, [rows, totalSize, running, children, followLatestKey]);
  const virtualRows = list.getVirtualItems();
  const entries = virtualRows.map((item, index) => ({
    i: item.index,
    before: item.start - (virtualRows[index - 1]?.end ?? 0),
  }));
  const after = totalSize - (virtualRows.at(-1)?.end ?? 0);
  const visibleKeys = entries.map(({ i }) => rows[i].key).join("\n");
  useLayoutEffect(() => {
    if (measuredFontSize.current === fontSize) return;
    measuredFontSize.current = fontSize;
    const el = scroll.current;
    const top = el?.scrollTop ?? 0;
    const margin = el && listWrap.current ? scrollOffsetOfElement(listWrap.current, el) : 0;
    const row = follow.current ? undefined : list.getVirtualItemForOffset(Math.max(0, top - margin));
    const offset = top - (row?.start ?? 0);
    estimates.current.clear();
    list.measure();
    if (!row) return;
    const frame = requestAnimationFrame(() => {
      list.getTotalSize();
      const next = list.measurementsCache[row.index];
      if (next) {
        follow.current = false;
        list.scrollToOffset(next.start + offset);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [fontSize, list]);
  useLayoutEffect(() => {
    if (!scroll.current?.clientHeight) return;
    for (const node of listWrap.current?.querySelectorAll<HTMLElement>(":scope > [data-index]") ?? []) {
      const index = Number(node.dataset.index);
      const key = keyAt.current[index]?.key;
      if (key !== undefined && !list.itemSizeCache.has(key)) list.resizeItem(index, node.getBoundingClientRect().height);
    }
  }, [visibleKeys, list, fontSize]);
  const restoringEnd = follow.current && !find.needle && target < 0 &&
    !entries.some(({ i }) => i === rows.length - 1);
  const previews = restoringEnd ? "" : entries
    .filter(({ i }) => rows[i].preview)
    .map(({ i }) => rows[i].key)
    .join("\n");
  const pages = useMemo(
    () =>
      previews ? chatPageOffsets(threadId, previews.split("\n")).join(",") : "",
    [threadId, previews],
  );
  const [pageFailed, setPageFailed] = useState(false);
  const [earlierFailed, setEarlierFailed] = useState(false);
  const earlier = useRef<AbortController | null>(null);
  const retryHistory = useRef<() => void>(() => {});
  const fetchEarlier = useCallback(
    (key?: string, direction?: "forward" | "backward") => {
      if (earlier.current) return;
      const controller = new AbortController();
      earlier.current = controller;
      setEarlierFailed(false);
      void loadEarlierChat(threadId, key, controller.signal, direction)
        .catch(() => {
          if (!controller.signal.aborted) {
            retryHistory.current = () => fetchEarlier(key, direction);
            setEarlierFailed(true);
          }
        })
        .finally(() => {
          if (earlier.current === controller) earlier.current = null;
        });
    },
    [threadId],
  );
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const pinned = anchor.current && rows.findIndex((row) => row.key === anchor.current?.key);
    if (pinned && pinned > 0 && anchoredOffset(moved.current) !== undefined) {
      const held = list.shouldAdjustScrollPositionOnItemSizeChange;
      list.shouldAdjustScrollPositionOnItemSizeChange = () => false;
      for (const node of listWrap.current?.querySelectorAll<HTMLElement>(":scope > [data-index]") ?? []) {
        const index = Number(node.dataset.index);
        if (index < pinned) list.resizeItem(index, node.getBoundingClientRect().height);
      }
      list.shouldAdjustScrollPositionOnItemSizeChange = held;
    }
    const offset = anchoredOffset(moved.current);
    if (offset !== undefined) {
      el.scrollTop = offset;
      lastTop.current = el.scrollTop;
      list.scrollOffset = el.scrollTop;
    }
    if (offset !== undefined || anchor.current?.index !== undefined) holdAnchor();
    else if (rows.some((row) => row.key === anchor.current?.key)) anchor.current = null;
  }, [rows]);
  useEffect(() => {
    const savedKey = saved.current?.key;
    if (
      savedKey &&
      !follow.current &&
      !keyAt.current.some((row) => row.key === savedKey)
    ) {
      anchor.current = { key: savedKey, offset: saved.current?.offset ?? 0 };
      fetchEarlier(savedKey);
    }
    return () => {
      earlier.current?.abort();
      earlier.current = null;
    };
  }, [fetchEarlier]);
  const [, redraw] = useState(0);
  const drawn = useRef(new Set<number>());
  drawn.current = new Set(entries.map(({ i }) => i));
  const redraws = useRef(0);
  const coverViewport = useCallback(() => {
    const el = scroll.current;
    if (!el?.clientHeight || !keyAt.current.length) return;
    const top = el.scrollTop - (listWrap.current ? scrollOffsetOfElement(listWrap.current, el) : 0);
    const covered = [top, top + el.clientHeight - 1].every((offset) => {
      if (offset < 0 || offset >= list.getTotalSize()) return true;
      const row = list.getVirtualItemForOffset(offset);
      return !row || drawn.current.has(row.index);
    });
    if (covered) {
      redraws.current = 0;
      return;
    }
    if (redraws.current >= 3) return;
    redraws.current++;
    list.scrollOffset = el.scrollTop;
    redraw((count) => count + 1);
  }, [list]);
  useLayoutEffect(coverViewport);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const check = () => {
      redraws.current = 0;
      coverViewport();
    };
    el.addEventListener("scroll", check, { passive: true });
    return () => el.removeEventListener("scroll", check);
  }, [coverViewport]);
  const atGap = gapIndex >= 0 && entries.some((e) => e.i === gapIndex);
  const fillGap = useCallback(() => {
    const el = scroll.current;
    if (!el || gapIndex < 0 || earlier.current) return;
    const row = holdAnchor();
    fetchEarlier(
      undefined,
      row && row.index < gapIndex ? "forward" : "backward",
    );
  }, [fetchEarlier, holdAnchor, gapIndex]);
  useEffect(() => {
    if (atGap && !earlierFailed && !find.needle) fillGap();
  }, [gap, atGap, earlierFailed, find.needle, fillGap]);
  const [retryPage, setRetryPage] = useState(0);
  useEffect(() => {
    setPageFailed(false);
    if (!pages) return;
    let active = true;
    void loadChatPages(threadId, pages.split(",").map(Number)).catch(() => {
      if (active) setPageFailed(true);
    });
    return () => {
      active = false;
    };
  }, [threadId, pages, retryPage]);
  useEffect(() => {
    if (!find.needle || selected < 0 || occurrence === undefined) return;
    const node = stack.current?.querySelector(
      '[data-index="' + selected + '"]',
    );
    if (!node) return;
    const highlight =
      typeof Highlight !== "undefined" && "highlights" in CSS
        ? new Highlight()
        : null;
    let active: Range | undefined;
    let frame = 0;
    const reveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (active && scroll.current && target === selected)
          revealMatch(active, scroll.current);
      });
    };
    const update = () => {
      active = chatMatchRange(node, find.needle, occurrence);
      highlight?.clear();
      if (active && highlight) highlight.add(active);
      reveal();
    };
    update();
    if (highlight) CSS.highlights.set("chat-match", highlight);
    const resize = new ResizeObserver(reveal);
    resize.observe(node);
    const observer = new MutationObserver(update);
    observer.observe(node, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      if (highlight && CSS.highlights.get("chat-match") === highlight)
        CSS.highlights.delete("chat-match");
    };
  }, [selected, occurrence, target, find.needle, visibleKeys]);
  return (
    <section className="relative flex min-h-0 flex-1 flex-col bg-chat-pane">
      {find.open && (
        <div
          role="search"
          data-native-chat-find-bar="true"
          className="absolute right-4 top-2 z-20 flex w-85 max-w-[calc(100%-2rem)] items-center gap-1 rounded-lg border border-floating-border bg-floating-surface px-2 py-1 text-foreground shadow-floating backdrop-blur-sm"
          onMouseDown={(event) => {
            if (
              event.target instanceof Element &&
              !event.target.closest("button, input")
            ) {
              event.preventDefault();
              find.input.current?.focus();
            }
          }}
        >
          <input
            ref={find.input}
            aria-label={msg("Find in chat")}
            placeholder={msg("Find in chat")}
            className="min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            value={find.query}
            onChange={(e) => find.change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                find.step(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <span
            className="max-w-[55%] shrink-0 truncate px-1 text-xs tabular-nums text-muted-foreground"
            aria-live="polite"
          >
            {find.failed
              ? msg("Could not search this chat")
              : find.needle && !find.count && find.settled
                ? msg("No results")
                : `${find.position}/${find.count}`}
          </span>
          <div className="mx-0.5 h-4 w-px bg-border" />
          <Hint label={msg("Previous match")}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={msg("Previous match")}
              disabled={!find.count}
              onClick={() => find.step(-1)}
            >
              <ChevronUp size={14} />
            </Button>
          </Hint>
          <Hint label={msg("Next match")}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={msg("Next match")}
              disabled={!find.count}
              onClick={() => find.step(1)}
            >
              <ChevronDown size={14} />
            </Button>
          </Hint>
          <div className="mx-0.5 h-4 w-px bg-border" />
          <Hint label={msg("Close search")}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={msg("Close search")}
              onClick={find.close}
            >
              <X size={14} />
            </Button>
          </Hint>
        </div>
      )}
      <div
        ref={scroll}
        data-native-chat-scroll
        tabIndex={-1}
        className="scrollbar-sleek relative h-full overflow-x-hidden overflow-y-scroll [overflow-anchor:none] [scrollbar-gutter:stable_both-edges] focus-visible:outline-none"
        onWheel={(event) => {
          setTargetKey(undefined);
          if (event.defaultPrevented || event.ctrlKey) return;
          const el = event.currentTarget;
          if (event.deltaY > 0) {
            leavingEnd.current = false;
            if (distanceToEnd(el) <= NATIVE_CHAT_FOLLOW_REARM_PX) follow.current = true;
          }
          if (event.deltaY >= 0 || !follow.current || el.scrollHeight <= el.clientHeight) return;
          let child = event.target instanceof Element ? event.target : null;
          while (child && child !== el) {
            if (child.scrollTop > 0 && /auto|scroll/.test(getComputedStyle(child).overflowY)) return;
            child = child.parentElement;
          }
          leavingEnd.current = running &&
            (event.deltaMode !== 0 || -event.deltaY > NATIVE_CHAT_FOLLOW_REARM_PX);
          follow.current = false;
        }}
        onTouchStart={(event) => {
          setTargetKey(undefined);
          touchY.current = event.touches[0]?.clientY;
        }}
        onTouchMove={(event) => {
          const nextY = event.touches[0]?.clientY;
          if (
            nextY !== undefined &&
            touchY.current !== undefined &&
            nextY > touchY.current + 1
          )
            follow.current = false;
          touchY.current = nextY;
        }}
        onTouchEnd={() => {
          touchY.current = undefined;
        }}
        onPointerDown={(event) => {
          setTargetKey(undefined);
          const bounds = event.currentTarget.getBoundingClientRect();
          scrollbarPointer.current = bounds.right - event.clientX <= 18;
        }}
        onPointerUp={() => {
          scrollbarPointer.current = false;
        }}
        onPointerCancel={() => {
          scrollbarPointer.current = false;
        }}
        onKeyDown={(event) => {
          setTargetKey(undefined);
          if (["ArrowUp", "PageUp", "Home"].includes(event.key))
            follow.current = false;
        }}
        onClickCapture={(event) => {
          if (!follow.current || !(event.target instanceof Element)) return;
          const button = event.target.closest(
            'button[aria-expanded="false"]:not([aria-haspopup])',
          );
          const row = button?.closest("[data-index]");
          if (!row || !button) return;
          expanding.current = button;
          requestAnimationFrame(async () => {
            const transitions = row
              .getAnimations({ subtree: true })
              .filter(
                (animation) =>
                  animation instanceof CSSTransition &&
                  animation.transitionProperty === "grid-template-rows",
              );
            await Promise.allSettled(
              transitions.map((animation) => animation.finished),
            );
            requestAnimationFrame(() => {
              if (expanding.current === button) expanding.current = null;
            });
          });
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const atEnd = distanceToEnd(el) <= NATIVE_CHAT_FOLLOW_REARM_PX;
          if (!atEnd) leavingEnd.current = false;
          if (atEnd) {
            if (!leavingEnd.current) follow.current = true;
          } else if (scrollbarPointer.current && el.scrollTop < lastTop.current - 1)
            follow.current = false;
          else if ((running || gliding.current) && follow.current && !expanding.current && !scrollbarPointer.current) {
            correctScroll.current?.();
            lastTop.current = el.scrollTop;
            return;
          }
          if (
            hasEarlier &&
            !atEnd &&
            !follow.current &&
            !find.needle &&
            el.scrollTop < Math.max(320, el.clientHeight * 3) &&
            el.scrollTop < lastTop.current &&
            !earlierFailed
          ) {
            holdAnchor();
            fetchEarlier();
          }
          lastTop.current = el.scrollTop;
          if (atEnd && unreadKey) setUnreadKey("");
          setAway(!atEnd);
        }}
      >
        <div ref={frame}>
          <div className="native-chat-transcript-inset overflow-x-clip pt-10 pb-8">
            <NativeChatTranscriptColumn ref={stack}>
              <div ref={content} className="flex w-full flex-col gap-4">
                {hasEarlier && (
                  <button
                    type="button"
                    className="self-center text-xs text-chat-link hover:opacity-80"
                    onClick={() => {
                      follow.current = false;
                      holdAnchor();
                      fetchEarlier();
                    }}
                  >
                    {msg("Load earlier messages")}
                  </button>
                )}
                <div
                  ref={listWrap}
                  className="relative flex w-full flex-col"
                  style={{
                    minHeight: totalSize,
                    paddingBottom: after,
                    justifyContent: follow.current ? "flex-end" : undefined,
                  }}
                >
                  {entries.map(({ i, before }) => (
                    <div
                      key={rows[i].key}
                      className="relative flex w-full min-w-0 shrink-0 flex-col [overflow-wrap:anywhere]"
                      data-match={i === selected || undefined}
                      data-index={i}
                      ref={list.measureElement}
                      style={{
                        paddingTop: chatRowGap(rows[i - 1], rows[i]),
                        marginTop: before,
                      }}
                    >
                      {i === gapIndex && (
                        <button
                          type="button"
                          className="text-chat-link hover:opacity-80"
                          onClick={fillGap}
                        >
                          {msg("Load more")}
                        </button>
                      )}
                      {i === unread && (
                        <NativeChatDividerRow label={msg("New")} />
                      )}
                      <TranscriptItem
                        index={i}
                        sourceIndex={rows[i].index}
                        searching={i === selected}
                        expandedGroup={expandedGroup}
                        jump={jump}
                        render={render}
                      />
                    </div>
                  ))}
                </div>
                {children}
              </div>
            </NativeChatTranscriptColumn>
          </div>
        </div>
      </div>
      <NativeChatMessageRail
        rail={rail}
        railRef={railRef}
        scrollRef={scroll}
        onSelect={handleRailSelect}
        onReaderScroll={(deltaY) => {
          setTargetKey(undefined);
          if (deltaY < 0) follow.current = false;
        }}
      />
      <NativeChatJumpToLatest
        visible={away}
        onJump={() => {
          expanding.current = null;
          leavingEnd.current = false;
          follow.current = true;
          setTargetKey(undefined);
          if (scroll.current)
            scroll.current.scrollTo({
              top: scroll.current.scrollHeight,
              behavior: running ? "instant" : "smooth",
            });
        }}
      />
      {(pageFailed || earlierFailed) && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-center gap-2 py-1 text-xs text-destructive"
        >
          {msg("Could not load messages")}
          <button
            type="button"
            className="text-chat-link hover:opacity-80"
            onClick={() =>
              earlierFailed
                ? retryHistory.current()
                : setRetryPage((value) => value + 1)
            }
          >
            {msg("Retry")}
          </button>
        </div>
      )}
    </section>
  );
}
