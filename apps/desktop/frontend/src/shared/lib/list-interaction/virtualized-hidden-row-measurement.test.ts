import { expect, it } from "vitest";
import { shouldAdjustListScroll } from "./virtualized-hidden-row-measurement";

function position(scrollOffset: number, scrollTop = scrollOffset) {
  return { scrollOffset, scrollElement: { scrollTop, scrollHeight: 1400, clientHeight: 400 } };
}

it("only compensates for rows above the viewport while reading", () => {
  expect(shouldAdjustListScroll({ end: 100 }, 18, position(200))).toBe(true);
  expect(shouldAdjustListScroll({ end: 240 }, 18, position(200))).toBe(false);
  expect(shouldAdjustListScroll({ end: 100 }, 18, position(0))).toBe(false);
});

it("does not undo a wheel gesture while a previous frame is being measured", () => {
  expect(shouldAdjustListScroll({ end: 100 }, -10, position(300, 1000))).toBe(false);
  expect(shouldAdjustListScroll({ end: 100 }, -10, position(400, 0))).toBe(false);
});

it("keeps the end visible as the final rows grow", () => {
  expect(shouldAdjustListScroll({ end: 1400 }, 30, position(1000))).toBe(true);
  expect(shouldAdjustListScroll({ end: 1400 }, 30, position(980))).toBe(false);
});
