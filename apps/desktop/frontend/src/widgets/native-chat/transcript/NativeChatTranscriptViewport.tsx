import { msg } from "../../../shared/i18n/use-translate";
import { NativeChatTranscriptColumn } from "./NativeChatTranscriptColumn";
import { NativeChatMessageRail } from "./NativeChatMessageRail";
import { NativeChatJumpToLatest } from "./NativeChatJumpToLatest";
import { NativeChatDividerRow } from "./NativeChatDividerRow";
import { loadChatPages } from "../../../entities/session/model/threads-store";
import { api } from "../../../shared/api/client";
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
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  chatRowGap,
  estimateChatRow,
  searchChatRows,
  type ChatRow,
} from "./lib/chat-rows";

type ViewportState = {
  sizes: VirtualItem[];
  key?: string;
  offset: number;
  follow: boolean;
};
const retained = new Map<string, ViewportState>();

const TranscriptItem = memo(function TranscriptItem({index, render}: {index: number; render: (index: number) => ReactNode}) {
  return render(index);
});

export function NativeChatTranscriptViewport({
  threadId,
  rows,
  running,
  render,
  onSearch,
  children,
}: {
  onSearch: (searching: boolean) => void;
  threadId: string;
  rows: ChatRow[];
  running: boolean;
  render: (index: number) => ReactNode;
  children?: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= 512);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const saved = useRef(retained.get(threadId));
  const follow = useRef(saved.current?.follow ?? true);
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
    [rows, unreadKey]
  );
  const [away, setAway] = useState(false);
  const [runway, setRunway] = useState(0);
  const spacer = useRef<HTMLDivElement>(null);
  const lastPrompt = useRef(-1);
  const lastTop = useRef(0);
  const [targetKey, setTargetKey] = useState<string>();
  const target = useMemo(
    () => (targetKey ? rows.findIndex((r) => r.key === targetKey) : -1),
    [rows, targetKey]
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
    >()
  );
  const [query, setQuery] = useState<string | null>(null);
  const [match, setMatch] = useState(0);
  const [results, setResults] = useState<string[]>([]);
  useEffect(() => {
    setResults([]);
    if (!query?.trim() || !threadId) return;
    const abort = new AbortController();
    const timer = setTimeout(
      () =>
        void api<string[]>("chat/find", { id: threadId, query }, abort.signal)
          .then(setResults)
          .catch(() => {}),
      100
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [threadId, query]);
  const matches = useMemo(() => {
    const keys = new Set(results);
    return Array.from(
      new Set([
        ...searchChatRows(rows, query || ""),
        ...rows.flatMap((r, i) =>
          keys.has(r.key) || r.sources?.some((k) => keys.has(k)) ? [i] : []
        ),
      ])
    ).sort((a, b) => a - b);
  }, [rows, results, query]);
  const prompts = useMemo(
    () => rows.flatMap((row, i) => (row.kind === "user" ? [i] : [])),
    [rows]
  );
  const virtual = rows.length > 50;
  lastPrompt.current = prompts.at(-1) ?? -1;
  const getItemKey = useCallback((i: number) => rows[i].key, [rows]);
  const list = useVirtualizer({
    useAnimationFrameWithResizeObserver: true,
    initialMeasurementsCache: saved.current?.sizes,
    measureElement: (el, entry, instance) =>
      el.getClientRects().length
        ? measureElement(el, entry, instance)
        : instance.itemSizeCache.get(
            rows[Number(el.getAttribute("data-index"))]?.key
          ) || 24,
    count: rows.length,
    enabled: virtual,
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
        return prev.height;
      const height = estimateChatRow(row, width);
      estimates.current.set(row.key, {
        kind: row.kind,
        text: row.text,
        width,
        images: row.images,
        height,
      });
      return height;
    },
    overscan: 6,
    gap: 0,
    rangeExtractor: (range) =>
      Array.from(
        new Set([
          ...defaultRangeExtractor(range),
          unread,
          target,
          running ? rows.length - 1 : -1,
        ])
      )
        .filter((i) => i >= 0 && i < rows.length)
        .sort((a, b) => a - b),
  });
  const jump = useCallback(
    (i: number) => {
      if (i < 0 || i >= rows.length) return;
      follow.current = false;
      setTargetKey(keyAt.current[i].key);
      if (virtual) list.scrollToIndex(i, { align: "center" });
      else
        stack.current
          ?.querySelector('[data-index="' + i + '"]')
          ?.scrollIntoView({ block: "center" });
    },
    [list, virtual, rows.length]
  );
  useLayoutEffect(() => {
    if (!virtual || target < 0 || !stack.current) return;
    const element = stack.current;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (element.clientWidth && !follow.current)
          list.scrollToIndex(target, { align: "center" });
      });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [list, virtual, target]);
  useEffect(() => {
    function find(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "f" ||
        !scroll.current?.clientHeight
      )
        return;
      const pane = scroll.current.closest("[data-chat-thread]");
      if (
        document.activeElement !== document.body &&
        !pane?.contains(document.activeElement)
      )
        return;
      event.preventDefault();
      setQuery((prev) => prev ?? "");
    }
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);
  useEffect(() => {
    onSearch(!!query?.trim());
  }, [query, onSearch]);
  const selected = matches.length ? matches[match % matches.length] : -1;
  useEffect(() => {
    if (selected >= 0) jump(selected);
  }, [selected, jump]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !stack.current) return;
    const align = () => {
      if (!el.clientHeight) return;
      const end = spacer.current?.getBoundingClientRect().top;
      const prompt = el.querySelector<HTMLElement>(`[data-index="${lastPrompt.current}"]`);
      if (end !== undefined && prompt) {
        const inset = parseFloat(getComputedStyle(el.firstElementChild as HTMLElement).paddingTop) || 0;
        const bottom = parseFloat(getComputedStyle(el.firstElementChild as HTMLElement).paddingBottom) || 0;
        setRunway(Math.max(0, Math.floor(el.clientHeight - inset - bottom - (end - prompt.getBoundingClientRect().top))));
      } else if (lastPrompt.current < 0) setRunway(0);
      if (follow.current) el.scrollTop = el.scrollHeight;
      const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 16;
      if (atEnd) follow.current = true;
      setAway(!atEnd);
    };
    if (saved.current && !follow.current) {
      if (saved.current.key && virtual) {
        const index = rows.findIndex((r) => r.key === saved.current?.key);
        if (index >= 0)
          list.scrollToOffset(
            (list.getOffsetForIndex(index, "start")?.[0] || 0) +
              saved.current.offset
          );
      } else if (saved.current.offset > 0) {
        el.scrollTop = saved.current.offset;
      }
    } else align();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(align);
    });
    observer.observe(stack.current);
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      const position = list.scrollOffset || el.scrollTop;
      const row = list.getVirtualItemForOffset(position);
      retained.delete(threadId);
      retained.set(threadId, {
        sizes: list.takeSnapshot(),
        key: row ? String(row.key) : undefined,
        offset: position - (row?.start || 0),
        follow: follow.current,
      });
      if (retained.size > 32) retained.delete(retained.keys().next().value!);
    };
  }, []);
  const entries = virtual
    ? list
        .getVirtualItems()
        .map((item) => ({ i: item.index, start: item.start }))
    : rows.map((_, i) => ({ i, start: 0 }));
  const visibleKeys = entries.map(({ i }) => rows[i].key).join("\n");
  useEffect(() => {
    loadChatPages(threadId, visibleKeys.split("\n"));
  }, [threadId, visibleKeys]);
  useEffect(() => {
    if (
      !query?.trim() ||
      selected < 0 ||
      !("highlights" in CSS) ||
      typeof Highlight === "undefined"
    )
      return;
    const node = stack.current?.querySelector(
      '[data-index="' + selected + '"]'
    );
    if (!node) return;
    const needle = query.trim().toLocaleLowerCase();
    const highlight = new Highlight();
    const update = () => {
      highlight.clear();
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        const content = (text.textContent || "").toLocaleLowerCase();
        let start = 0;
        for (
          let i = content.indexOf(needle, start);
          i >= 0;
          i = content.indexOf(needle, start)
        ) {
          const range = new Range();
          start = i + needle.length;
          if (start > (text.textContent?.length || 0)) break;
          range.setStart(text, i);
          range.setEnd(text, start);
          highlight.add(range);
        }
      }
    };
    update();
    CSS.highlights.set("chat-match", highlight);
    const observer = new MutationObserver(update);
    observer.observe(node, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      if (CSS.highlights.get("chat-match") === highlight)
        CSS.highlights.delete("chat-match");
    };
  }, [selected, query, visibleKeys]);
  return (
    <section className="relative flex min-h-0 flex-1 flex-col bg-chat-pane">
      {query !== null && (
        <div
          data-native-chat-find-bar="true"
          className="absolute right-3 top-2 z-20 flex items-center gap-1.5 rounded-lg border border-floating-border bg-floating-surface px-2.5 py-1.5 text-xs shadow-floating"
        >
          <input
            autoFocus
            aria-label={msg("Find in chat")}
            placeholder={msg("Find in chat…")}
            className="w-44 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMatch(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setQuery(null);
              }
              if (e.key === "Enter" && matches.length)
                setMatch(
                  (i) =>
                    (i + (e.shiftKey ? matches.length - 1 : 1)) % matches.length
                );
            }}
          />
          <span className="tabular-nums text-muted-foreground">
            {matches.length ? (match % matches.length) + 1 : 0} /{" "}
            {matches.length}
          </span>
          <button
            type="button"
            aria-label={msg("Previous match")}
            disabled={!matches.length}
            className="rounded px-1 hover:bg-accent disabled:opacity-40"
            onClick={() =>
              setMatch((i) => (i + matches.length - 1) % matches.length)
            }
          >
            ↑
          </button>
          <button
            type="button"
            aria-label={msg("Next match")}
            disabled={!matches.length}
            className="rounded px-1 hover:bg-accent disabled:opacity-40"
            onClick={() => setMatch((i) => (i + 1) % matches.length)}
          >
            ↓
          </button>
          <button
            type="button"
            aria-label={msg("Close search")}
            className="rounded px-1 hover:bg-accent"
            onClick={() => setQuery(null)}
          >
            ×
          </button>
        </div>
      )}
      <div
        ref={scroll}
        data-native-chat-scroll tabIndex={-1} className="scrollbar-sleek relative h-full overflow-x-hidden overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges] focus-visible:outline-none"
        onWheel={() => setTargetKey(undefined)}
        onTouchStart={() => setTargetKey(undefined)}
        onPointerDown={() => setTargetKey(undefined)}
        onKeyDown={() => setTargetKey(undefined)}
        onScroll={(e) => {
          const el = e.currentTarget;
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 16;
          if (atEnd) follow.current = true;
          else if (el.scrollTop < lastTop.current - 1) follow.current = false;
          lastTop.current = el.scrollTop;
          if (atEnd) setUnreadKey("");
          setAway(!atEnd);
        }}
      >
        <div className={`native-chat-transcript-inset overflow-x-clip pt-10 pb-5 ${wide && prompts.length ? "px-9" : "px-3 sm:px-4"}`}>
        <NativeChatTranscriptColumn ref={stack}>
          <div
            className="relative flex w-full flex-col"
            style={virtual ? { height: list.getTotalSize() } : undefined}
          >
            {entries.map(({ i, start }) => (
              <div
                key={rows[i].key}
                className="flex w-full min-w-0 flex-col [overflow-wrap:anywhere]"
                data-match={(query && i === selected) || undefined}
                data-index={i}
                ref={virtual ? list.measureElement : undefined}
                style={{
                  paddingTop: chatRowGap(rows[i - 1], rows[i]),
                  ...(virtual
                    ? {
                        position: "absolute",
                        transform: "translateY(" + start + "px)",
                      }
                    : undefined),
                }}
              >
                {i === unread && <NativeChatDividerRow label={msg("New")} />}
                <TranscriptItem index={i} render={render} />
              </div>
            ))}
          </div>
          {children}
          <div ref={spacer} aria-hidden="true" data-native-chat-runway="" style={{ height: runway }} />
        </NativeChatTranscriptColumn>
        </div>
      </div>
      {wide && prompts.length > 0 && (
        <NativeChatMessageRail
          rows={rows}
          prompts={prompts}
          activeSlot={entries[0]?.i}
          onSelect={jump}
        />
      )}
      <NativeChatJumpToLatest visible={away} onJump={() => {
        follow.current = true;
        setTargetKey(undefined);
        if (scroll.current) scroll.current.scrollTo({ top: scroll.current.scrollHeight, behavior: "smooth" });
      }} />
    </section>
  );
}
