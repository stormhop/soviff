// The long-chat list beside the rail: inline (no portal, no global Escape) so hover mode never owns focus or keys.

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { MENU_SURFACE_CLASS } from "../../../shared/ui/menu-surface";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { formatMessageTimestamp } from "./lib/activity-summary";
import {
  filterNativeChatRailItems,
  nativeChatRailItemLabel,
  nativeChatRailRowDisplay,
  type NativeChatRailItem,
} from "./lib/rail-ticks";
import type { NativeChatRailListMode } from "./lib/use-native-chat-rail-list-open";

const ROW_PX = 28;
const LIST_PAD_TOP_PX = 8;
const LIST_PAD_BOTTOM_PX = 8;
const TIME_CLASS = "text-xs whitespace-nowrap tabular-nums";
// Bold accent text, not a fill: a translucent fill over the muted row text reads muddy in dark.
const MARK_CLASS = "bg-transparent p-0 font-semibold text-theme-accent";

export function NativeChatRailMessagePanel({
  panelRef,
  panelId,
  items,
  positions,
  activeId,
  mode,
  focusRequest,
  onPick,
  onEscape,
  onPromote,
  onFocusLeave,
  onPointerEnter,
  onPointerLeave,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  panelId: string;
  /** Loaded prompts, oldest first. */
  items: readonly NativeChatRailItem[];
  /** Each message's place in the whole conversation, as its tick numbers it. */
  positions: ReadonlyMap<string, number>;
  activeId: string | null;
  mode: NativeChatRailListMode;
  focusRequest: number;
  onPick: (id: string) => void;
  onEscape: () => void;
  onPromote: () => void;
  onFocusLeave: () => void;
  onPointerEnter: (event: React.PointerEvent) => void;
  onPointerLeave: (event: React.PointerEvent) => void;
}): React.JSX.Element {
  const focused = mode === "focus";
  const [query, setQuery] = useState("");
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const alignRef = useRef<"center" | "auto">("center");

  const results = useMemo(() => filterNativeChatRailItems(items, query), [items, query]);
  const times = useMemo(() => {
    const now = Date.now();
    const byId = new Map<string, string>();
    for (const item of items) {
      if (item.createdAt) {
        const formatted = formatMessageTimestamp(item.createdAt, now);
        if (formatted) byId.set(item.id, formatted);
      }
    }
    return byId;
  }, [items]);

  let highlightIndex = results.findIndex((result) => result.item.id === highlightId);
  if (highlightIndex === -1 && results.length > 0) {
    const active = query.trim() ? -1 : results.findIndex((result) => result.item.id === activeId);
    highlightIndex = active !== -1 ? active : query.trim() ? 0 : results.length - 1;
  }

  const optionId = (id: string): string => `${panelId}-opt-${encodeURIComponent(id)}`;

  const virtualizer = useVirtualizer({
    count: results.length,
    getScrollElement: () => listRef.current,
    getItemKey: (i) => results[i]?.item.id ?? i,
    estimateSize: () => ROW_PX,
    overscan: 10,
    paddingStart: LIST_PAD_TOP_PX,
    paddingEnd: LIST_PAD_BOTTOM_PX,
  });

  // Keep the highlight in view when it or the results move; wheel browsing changes neither.
  useLayoutEffect(() => {
    if (highlightIndex < 0 || !listRef.current?.clientHeight) {
      return;
    }
    virtualizer.scrollToIndex(highlightIndex, { align: alignRef.current });
    alignRef.current = "auto";
  }, [highlightIndex, results, virtualizer]);

  // A keyboard open moves focus to the filter, also when hover had already mounted the panel.
  useLayoutEffect(() => {
    if (focused && focusRequest > 0) {
      filterRef.current?.focus();
    }
  }, [focusRequest, focused]);

  const virtualItems = virtualizer.getVirtualItems();
  const highlighted = highlightIndex < 0 ? undefined : results[highlightIndex];
  const highlightMounted = virtualItems.some((item) => item.index === highlightIndex);

  const move = (step: number): void => {
    const next = results[Math.min(results.length - 1, Math.max(0, highlightIndex + step))];
    if (next) {
      setHighlightId(next.item.id);
    }
  };

  // Enter acts on what the reader can see: an offscreen highlight is scrolled in first.
  const pickHighlighted = (): void => {
    const list = listRef.current;
    if (!highlighted || !list) {
      return;
    }
    const listRect = list.getBoundingClientRect();
    if (listRect.height <= 0) {
      return;
    }
    const option = document.getElementById(optionId(highlighted.item.id));
    const rect = option?.getBoundingClientRect();
    if (rect && rect.bottom > listRect.top && rect.top < listRect.bottom) {
      onPick(highlighted.item.id);
      return;
    }
    virtualizer.scrollToIndex(highlightIndex, { align: "auto" });
  };

  const matchCount = query.trim()
    ? msg("{{v0}} of {{v1}}", { v0: results.length, v1: items.length })
    : null;
  const noMatches = results.length === 0 ? msg("No messages match") : null;
  // The list keeps the full list's height while filtering, so the field never moves.
  const listHeight = items.length * ROW_PX + LIST_PAD_TOP_PX + LIST_PAD_BOTTOM_PX;
  const filterLabel = msg("Filter your messages");
  const listId = `${panelId}-list`;

  return (
    <div
      ref={panelRef}
      id={panelId}
      role={focused ? "dialog" : undefined}
      aria-label={focused ? msg("Your messages") : undefined}
      data-native-chat-rail-panel
      data-native-chat-typing-redirect-ignore="true"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      // A hover-opened list leaves focus where it was: only the filter takes it.
      onPointerDown={(event) => {
        if (event.target !== filterRef.current) {
          event.preventDefault();
        }
      }}
      onFocus={() => {
        if (!focused) {
          onPromote();
        }
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) {
          return;
        }
        // The window losing focus keeps the panel; the filter regains focus with it.
        if (next === null && !document.hasFocus()) {
          return;
        }
        onFocusLeave();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (query.length > 0) {
          alignRef.current = "center";
          setHighlightId(null);
          setQuery("");
          return;
        }
        onEscape();
      }}
      className={cn(
        MENU_SURFACE_CLASS,
        "absolute top-1/2 right-[44px] z-20 flex max-h-[60%] w-[300px] -translate-y-1/2 flex-col rounded-[10px] p-0"
      )}
    >
      <div className="relative m-2 mb-0 flex shrink-0 items-center gap-2">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={filterRef}
          density="compact"
          inset="leadingIcon"
          className="flex-1"
          autoComplete="off"
          value={query}
          placeholder={filterLabel}
          aria-label={filterLabel}
          role={focused ? "combobox" : undefined}
          aria-controls={focused ? listId : undefined}
          aria-expanded={focused ? true : undefined}
          aria-autocomplete={focused ? "list" : undefined}
          aria-activedescendant={
            focused && highlighted && highlightMounted ? optionId(highlighted.item.id) : undefined
          }
          onChange={(event) => {
            const next = event.target.value;
            alignRef.current = next.trim() ? "auto" : "center";
            setHighlightId(null);
            setQuery(next);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              move(event.key === "ArrowDown" ? 1 : -1);
            } else if (event.key === "Enter") {
              event.preventDefault();
              pickHighlighted();
            }
          }}
        />
        {matchCount === null ? null : (
          <span aria-hidden className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {matchCount}
          </span>
        )}
      </div>
      <div role="status" aria-hidden={!focused} className="sr-only">
        {noMatches ?? matchCount}
      </div>
      <div
        ref={listRef}
        className="scrollbar-sleek relative min-h-0 shrink overflow-y-auto overscroll-contain px-2"
        style={{ height: listHeight }}
      >
        {noMatches === null ? null : (
          <p aria-hidden className="px-2 pt-2 text-xs text-muted-foreground">
            {noMatches}
          </p>
        )}
        <div
          id={listId}
          role={focused ? "listbox" : undefined}
          aria-label={focused ? msg("Your messages") : undefined}
          className="relative w-full"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualItems.map((virtualItem) => {
            const result = results[virtualItem.index];
            if (!result) {
              return null;
            }
            const { item } = result;
            const selected = virtualItem.index === highlightIndex;
            const current = item.id === activeId;
            const display = nativeChatRailRowDisplay(nativeChatRailItemLabel(item), result.match);
            const { mark } = display;
            return (
              <div
                key={virtualItem.key}
                id={optionId(item.id)}
                role={focused ? "option" : undefined}
                aria-selected={focused ? selected : undefined}
                aria-setsize={focused ? results.length : undefined}
                aria-posinset={focused ? virtualItem.index + 1 : undefined}
                tabIndex={-1}
                // Only a keyboard cursor fills the row; the pointer's row shows by hover.
                data-selected={focused && selected}
                data-current={current || undefined}
                onPointerMove={() => {
                  if (focused && highlightId !== item.id) {
                    setHighlightId(item.id);
                  }
                }}
                onClick={() => onPick(item.id)}
                className={cn(
                  "jump-palette-item absolute top-0 left-0 flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  // The reader's place: an accent bar and bold title, kept apart from the hover and keyboard fill.
                  "data-current:text-foreground data-current:before:absolute data-current:before:top-1/2 data-current:before:left-0.5 data-current:before:h-3.5 data-current:before:w-[3px] data-current:before:-translate-y-1/2 data-current:before:rounded-full data-current:before:bg-theme-accent"
                )}
                style={{ transform: `translateY(${virtualItem.start}px)` }}
              >
                <span className="min-w-6 shrink-0 text-right tabular-nums opacity-70">
                  {(positions.get(item.id) ?? 0) + 1}
                </span>
                <span className={cn("min-w-0 flex-1 truncate", current && "font-semibold")}>
                  {mark === null ? (
                    display.text
                  ) : (
                    <>
                      {display.text.slice(0, mark.start)}
                      <mark className={MARK_CLASS}>{display.text.slice(mark.start, mark.end)}</mark>
                      {display.text.slice(mark.end)}
                    </>
                  )}
                </span>
                {times.has(item.id) ? (
                  <span className={cn(TIME_CLASS, "shrink-0 text-right text-muted-foreground")}>
                    {times.get(item.id)}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
