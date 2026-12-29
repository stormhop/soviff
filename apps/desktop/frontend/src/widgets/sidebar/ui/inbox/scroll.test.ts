import { expect, it } from "vitest";
import { keptScrollTop } from "./model";

it("moves the list when the browser left the offset alone", () => {
  expect(keptScrollTop(4818, 4818, -1120, false)).toBe(3698);
  expect(keptScrollTop(4818, 4840, -1120, false)).toBe(3720);
});

it("does not move the list again after the browser anchored it", () => {
  expect(keptScrollTop(4818, 3698, -1120, false)).toBe(3698);
  expect(keptScrollTop(500, 1620, 1120, false)).toBe(1620);
});

it("restores the offset after the browser clamped it", () => {
  expect(keptScrollTop(4818, 4300, -1120, true)).toBe(3698);
});
