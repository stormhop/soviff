import { Fragment, useCallback, useRef, type ReactNode } from "react";
import { observeElementOffset, useVirtualizer, type VirtualizerOptions } from "@tanstack/react-virtual";

export const TOOL_RUN_WINDOW_MIN_ROWS = 50;
const ROW_ESTIMATE_PX = 26;
const OVERSCAN = 10;

export type ToolRunMemberRow = { key: string; render: () => ReactNode };

type ObserveOffset = VirtualizerOptions<HTMLDivElement, HTMLDivElement>["observeElementOffset"];

function observeMembersOffset(
  members: HTMLDivElement | null,
  instance: Parameters<ObserveOffset>[0],
  onOffset: Parameters<ObserveOffset>[1],
): ReturnType<ObserveOffset> {
  const viewport = instance.scrollElement;
  if (!members || !viewport) return;
  const readOffset = (isScrolling: boolean) => {
    if (viewport.clientHeight > 0) {
      onOffset(
        viewport.getBoundingClientRect().top + viewport.clientTop - members.getBoundingClientRect().top,
        isScrolling,
      );
    }
  };
  const stopScroll = observeElementOffset(instance, (_, isScrolling) => readOffset(isScrolling));
  readOffset(false);
  if (typeof ResizeObserver === "undefined") return stopScroll;
  let frame = 0;
  const observer = new ResizeObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      readOffset(instance.isScrolling);
    });
  });
  observer.observe(members);
  const content = members.closest("[data-native-chat-transcript-column]")?.firstElementChild;
  if (content) observer.observe(content);
  observer.observe(viewport);
  return () => {
    stopScroll?.();
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
}

function WindowedMembers({ rows }: { rows: readonly ToolRunMemberRow[] }) {
  const membersRef = useRef<HTMLDivElement | null>(null);
  const getItemKey = useCallback((index: number) => rows[index]?.key ?? index, [rows]);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    indexAttribute: "data-tool-index",
    useAnimationFrameWithResizeObserver: true,
    getScrollElement: () => membersRef.current?.closest<HTMLDivElement>("[data-native-chat-scroll]") ?? null,
    observeElementOffset: (instance, onOffset) => observeMembersOffset(membersRef.current, instance, onOffset),
    scrollToFn: () => undefined,
    estimateSize: () => ROW_ESTIMATE_PX,
    getItemKey,
    overscan: OVERSCAN,
  });
  const items = virtualizer.getVirtualItems();
  const total = virtualizer.getTotalSize();
  const drawn = items.length
    ? items
    : rows.slice(0, OVERSCAN).map((_, index) => ({ index, start: index * ROW_ESTIMATE_PX }));
  return (
    <div ref={membersRef} data-native-chat-tool-run-windowed="" className="relative" style={{ height: total }}>
      {drawn.map(({ index, start }) => {
        const row = rows[index];
        return row && (
          <div
            key={row.key}
            ref={virtualizer.measureElement}
            data-tool-index={index}
            data-native-chat-tool-run-row={row.key}
            className="absolute inset-x-0 top-0"
            style={{ transform: "translateY(" + start + "px)" }}
          >
            {row.render()}
          </div>
        );
      })}
    </div>
  );
}

export function NativeChatToolRunMembers({
  rows,
  drawEveryRow = false,
}: {
  rows: readonly ToolRunMemberRow[];
  drawEveryRow?: boolean;
}) {
  if (drawEveryRow || rows.length < TOOL_RUN_WINDOW_MIN_ROWS) {
    return (
      <>
        {rows.map((row) => (
          <Fragment key={row.key}>{row.render()}</Fragment>
        ))}
      </>
    );
  }
  return <WindowedMembers rows={rows} />;
}
