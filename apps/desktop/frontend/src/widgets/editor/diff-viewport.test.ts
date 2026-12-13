import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { disposeAfterScroll } from "./diff-viewport";

vi.mock("./monaco", () => ({}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("releases detached editors together when their diff stops scrolling", () => {
  const panel = new EventTarget();
  const other = new EventTarget();
  const dispose = vi.fn();
  const separate = vi.fn();
  disposeAfterScroll(panel, { dispose });
  disposeAfterScroll(other, { dispose: separate });
  vi.advanceTimersByTime(80);
  disposeAfterScroll(panel, { dispose });
  vi.advanceTimersByTime(80);
  expect(separate).toHaveBeenCalledOnce();
  panel.dispatchEvent(new Event("scroll"));
  vi.advanceTimersByTime(80);
  expect(dispose).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(dispose).toHaveBeenCalledTimes(2);
  panel.dispatchEvent(new Event("scroll"));
  expect(vi.getTimerCount()).toBe(0);
});

it("bounds the queue during continuous scrolling and disposes each editor once", () => {
  const panel = new EventTarget();
  const editors = Array.from({ length: 64 }, () => ({ dispose: vi.fn() }));
  for (const editor of editors) {
    panel.dispatchEvent(new Event("scroll"));
    disposeAfterScroll(panel, editor);
  }
  expect(editors.filter((editor) => !editor.dispose.mock.calls.length).length).toBeLessThan(6);
  vi.runAllTimers();
  for (const editor of editors) expect(editor.dispose).toHaveBeenCalledOnce();
});
