import { describe, expect, it } from "vitest";
import { shouldAdjustTranscriptScroll } from "./scroll-adjust";

const row = (start: number, end: number) => ({
  key: "r",
  index: 0,
  start,
  end,
  size: end - start,
  lane: 0,
});
const virtualizer = (scrollOffset: number, measured = false) => ({
  scrollOffset,
  itemSizeCache: new Map(measured ? [["r", 100]] : []),
  scrollDirection: null,
});

describe("shouldAdjustTranscriptScroll", () => {
  it("keeps rows above the fold anchored while the virtualizer tracks the scroll", () => {
    expect(
      shouldAdjustTranscriptScroll(row(100, 200), virtualizer(4115), 4115),
    ).toBe(true);
    expect(
      shouldAdjustTranscriptScroll(row(5000, 5100), virtualizer(4115), 4115),
    ).toBe(false);
  });

  it("leaves a jump alone when scrollTop was written behind the virtualizer's back", () => {
    expect(
      shouldAdjustTranscriptScroll(row(100, 200), virtualizer(4115), 3462),
    ).toBe(false);
    expect(
      shouldAdjustTranscriptScroll(
        row(100, 200),
        virtualizer(4115, true),
        3462,
      ),
    ).toBe(false);
  });
});
