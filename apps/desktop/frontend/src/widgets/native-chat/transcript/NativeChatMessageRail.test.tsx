// @vitest-environment jsdom
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRef } from "react";
import {
  findActiveNativeChatRailItem,
  NATIVE_CHAT_FOLLOW_REARM_PX,
} from "./lib/active-rail-item";
import {
  buildNativeChatRailItems,
  filterNativeChatRailItems,
  nativeChatRailTickCapacity,
  selectNativeChatRailTicks,
  type NativeChatRailItem,
} from "./lib/rail-ticks";
import {
  NATIVE_CHAT_RAIL_IDLE_MS,
  useNativeChatMessageRail,
} from "./lib/use-native-chat-message-rail";
import { NativeChatMessageRail } from "./NativeChatMessageRail";
import type { ChatRow } from "./lib/chat-rows";

function makeRows(promptCount: number): ChatRow[] {
  const rows: ChatRow[] = [];
  for (let i = 0; i < promptCount; i += 1) {
    rows.push({ key: `u-${i}`, kind: "user", text: `Prompt ${i + 1}` });
    rows.push({ key: `a-${i}`, kind: "assistant", text: `Reply ${i + 1}` });
  }
  return rows;
}

describe("findActiveNativeChatRailItem", () => {
  const ticks = [
    { id: "u-0", slot: 0 },
    { id: "u-1", slot: 2 },
    { id: "u-2", slot: 4 },
  ];
  const virtualItems = [
    { index: 0, start: 0, end: 100 },
    { index: 1, start: 100, end: 300 },
    { index: 2, start: 300, end: 400 },
    { index: 3, start: 400, end: 700 },
    { index: 4, start: 700, end: 800 },
    { index: 5, start: 800, end: 1100 },
  ];

  it("highlights the prompt owning the row at scrollTop", () => {
    expect(
      findActiveNativeChatRailItem({
        ticks,
        virtualItems,
        scrollTop: 0,
        clientHeight: 400,
        scrollHeight: 1100,
        previousActiveId: null,
      }),
    ).toBe("u-0");

    expect(
      findActiveNativeChatRailItem({
        ticks,
        virtualItems,
        scrollTop: 320,
        clientHeight: 400,
        scrollHeight: 1100,
        previousActiveId: "u-0",
      }),
    ).toBe("u-1");

    expect(
      findActiveNativeChatRailItem({
        ticks,
        virtualItems,
        scrollTop: 500,
        clientHeight: 400,
        scrollHeight: 1100,
        previousActiveId: "u-0",
      }),
    ).toBe("u-1");
  });

  it("highlights the newest prompt when scrolled to the bottom band", () => {
    expect(
      findActiveNativeChatRailItem({
        ticks,
        virtualItems,
        scrollTop: 1100 - 400 - NATIVE_CHAT_FOLLOW_REARM_PX,
        clientHeight: 400,
        scrollHeight: 1100,
        previousActiveId: "u-1",
      }),
    ).toBe("u-2");
  });
});

describe("rail helpers", () => {
  it("computes tick capacity from pane height", () => {
    expect(nativeChatRailTickCapacity(800)).toBe(20);
    expect(nativeChatRailTickCapacity(100)).toBe(6);
    expect(nativeChatRailTickCapacity(10)).toBe(3);
  });

  it("samples long threads while keeping endpoints and keepIds", () => {
    const items = buildNativeChatRailItems(makeRows(40));
    const ticks = selectNativeChatRailTicks({
      items,
      keepIds: ["u-13"],
      maxTicks: 10,
    });
    expect(ticks).toHaveLength(10);
    expect(ticks[0]?.id).toBe("u-0");
    expect(ticks[ticks.length - 1]?.id).toBe("u-39");
    expect(ticks.some((t) => t.id === "u-13")).toBe(true);
  });

  it("filters rail items with match offsets", () => {
    const items = buildNativeChatRailItems([
      { key: "u-0", kind: "user", text: "Fix scroll jump" },
      { key: "u-1", kind: "user", text: "Update tests" },
    ]);
    const results = filterNativeChatRailItems(items, "JUMP");
    expect(results).toHaveLength(1);
    expect(results[0]?.item.id).toBe("u-0");
    expect(results[0]?.match).toEqual({ start: 11, end: 15 });
  });
});

describe("NativeChatMessageRail integration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(
      1200,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function Harness({
    rows,
    onSelect,
  }: {
    rows: ChatRow[];
    onSelect: (item: NativeChatRailItem) => void;
  }) {
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const railRef = useRef<HTMLDivElement | null>(null);
    const rail = useNativeChatMessageRail({
      scrollRef,
      rows,
      getVirtualItems: () =>
        rows.map((_, index) => ({
          index,
          start: index * 150,
          end: (index + 1) * 150,
        })),
    });
    return (
      <div className="relative">
        <div ref={scrollRef} data-testid="scroller" />
        <NativeChatMessageRail
          rail={rail}
          railRef={railRef}
          scrollRef={scrollRef}
          onSelect={(item) => {
            rail.onActivate(item.id);
            onSelect(item);
          }}
        />
      </div>
    );
  }

  it("updates active tick on scroll settle and jumps on click", () => {
    const onSelect = vi.fn();
    const rows = makeRows(4);
    const { container, getByTestId } = render(
      <Harness rows={rows} onSelect={onSelect} />,
    );
    const scroller = getByTestId("scroller");

    // Initial read settles after idle ms
    act(() => {
      vi.advanceTimersByTime(NATIVE_CHAT_RAIL_IDLE_MS);
    });
    expect(
      container
        .querySelector('[data-native-chat-rail-tick="u-0"]')
        ?.getAttribute("aria-current"),
    ).toBe("true");

    // Scroll to the second prompt (slot 2 -> start 300)
    scroller.scrollTop = 320;
    fireEvent.scroll(scroller);
    act(() => {
      vi.advanceTimersByTime(NATIVE_CHAT_RAIL_IDLE_MS);
    });
    expect(
      container
        .querySelector('[data-native-chat-rail-tick="u-1"]')
        ?.getAttribute("aria-current"),
    ).toBe("true");

    // Click the third prompt tick
    const thirdTick = container.querySelector<HTMLButtonElement>(
      '[data-native-chat-rail-tick="u-2"]',
    );
    expect(thirdTick).not.toBeNull();
    fireEvent.click(thirdTick!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toMatchObject({ id: "u-2", slot: 4 });
    expect(thirdTick?.getAttribute("aria-current")).toBe("true");
  });
});
