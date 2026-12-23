// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nextStreamCursor, useFadeLength, useSmoothStream } from "./smooth-stream";

let now = 0;
let request: ReturnType<typeof vi.fn<(frame: FrameRequestCallback) => number>>;
const cancel = vi.fn();

function paint(time: number) {
  now = time;
  act(() => request.mock.calls.at(-1)![0](time));
}

beforeEach(() => {
  now = 0;
  request = vi.fn<(frame: FrameRequestCallback) => number>().mockReturnValue(1);
  cancel.mockClear();
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  vi.spyOn(performance, "now").mockImplementation(() => now);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stream(text: string) {
  return renderHook(({ text, streaming }) => useSmoothStream(text, streaming), {
    initialProps: { text, streaming: true },
  });
}

it("spreads each arrival evenly and stops at word ends", () => {
  const text = "one two three four";
  const arrivals = [{ from: 0, to: text.length, at: 0 }];
  expect(text.slice(0, nextStreamCursor(text, 0, arrivals, 100))).toBe("one two");
  expect(text.slice(0, nextStreamCursor(text, 7, arrivals, 200))).toBe("one two three");
  expect(nextStreamCursor(text, 13, arrivals, 350)).toBe(text.length);
});

it("keeps one scheduled frame while text arrives and cancels it on unmount", () => {
  const view = stream("");
  view.rerender({ text: "one two ", streaming: true });
  view.rerender({ text: "one two three four", streaming: true });
  expect(request).toHaveBeenCalledTimes(1);
  expect(view.result.current).toBe("");
  paint(100);
  expect(view.result.current).toBe("one two");
  view.unmount();
  expect(cancel).toHaveBeenCalledWith(1);
});

it("finishes the last words after the response completes", () => {
  const view = stream("one ");
  paint(350);
  view.rerender({ text: "one two three four", streaming: false });
  expect(view.result.current).toBe("one ");
  paint(470);
  expect(view.result.current).toBe("one two three");
  paint(700);
  expect(view.result.current).toBe("one two three four");
});

it("shows replaced text and text that arrives outside a stream at once", () => {
  const view = stream("draft");
  expect(view.result.current).toBe("");
  paint(350);
  expect(view.result.current).toBe("draft");
  view.rerender({ text: "Another answer", streaming: true });
  expect(view.result.current).toBe("Another answer");
  view.rerender({ text: "Another answer", streaming: false });
  view.rerender({ text: "Another answer edited", streaming: false });
  expect(view.result.current).toBe("Another answer edited");
});

it("repaints long responses less often", () => {
  const text = "word ".repeat(2000);
  const view = stream(text);
  view.rerender({ text: text + "first second third fourth", streaming: true });
  paint(100);
  const shown = view.result.current;
  expect(shown.length).toBeGreaterThan(text.length);
  paint(116);
  expect(view.result.current).toBe(shown);
  paint(200);
  expect(view.result.current.length).toBeGreaterThan(shown.length);
});

it("fades only the words shown during the last 300 ms", () => {
  const view = renderHook(({ text }) => useFadeLength(text, true), { initialProps: { text: "" } });
  now = 100;
  view.rerender({ text: "one" });
  now = 200;
  view.rerender({ text: "one two" });
  expect(view.result.current).toBe(7);
  now = 420;
  view.rerender({ text: "one two three" });
  expect(view.result.current).toBe(10);
  now = 800;
  view.rerender({ text: "one two three" });
  expect(view.result.current).toBe(0);
});
