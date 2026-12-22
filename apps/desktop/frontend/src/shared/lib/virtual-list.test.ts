import { expect, it } from "vitest";
import { holdsPosition } from "./virtual-list";

function position(scrollOffset: number, scrollTop = scrollOffset) {
  return { scrollOffset, scrollElement: { scrollTop, scrollHeight: 1400, clientHeight: 400 } };
}

it("only compensates for rows above the viewport while reading", () => {
  expect(holdsPosition({ end: 100 }, 18, position(200))).toBe(true);
  expect(holdsPosition({ end: 240 }, 18, position(200))).toBe(false);
  expect(holdsPosition({ end: 100 }, 18, position(0))).toBe(false);
});

it("does not undo a wheel gesture while a previous frame is being measured", () => {
  expect(holdsPosition({ end: 100 }, -10, position(300, 1000))).toBe(false);
  expect(holdsPosition({ end: 100 }, -10, position(400, 0))).toBe(false);
});

it("keeps the end visible as the final rows grow", () => {
  expect(holdsPosition({ end: 1400 }, 30, position(1000))).toBe(true);
  expect(holdsPosition({ end: 1400 }, 30, position(980))).toBe(false);
});
