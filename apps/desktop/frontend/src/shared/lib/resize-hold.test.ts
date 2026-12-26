// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { beginResizeHold, endResizeHold, holdWidthWhileResizing } from "./resize-hold";

afterEach(() => vi.unstubAllGlobals());

it("keeps the text width steady while a divider moves a few pixels", () => {
  let notify = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { notify = callback; }
    observe() {}
    disconnect() {}
  });
  const pane = document.createElement("div");
  const frame = document.createElement("div");
  let width = 300;
  Object.defineProperty(pane, "clientWidth", { get: () => width });
  const stop = holdWidthWhileResizing(pane, frame);
  const move = (next: number) => {
    width = next;
    notify();
    return frame.style.width;
  };

  expect(move(290)).toBe("");
  beginResizeHold();
  expect(frame.style.width).toBe("290px");
  expect(move(276)).toBe("290px");
  expect(move(304)).toBe("290px");
  expect(move(262)).toBe("262px");
  expect(move(270)).toBe("262px");
  endResizeHold();
  expect(frame.style.width).toBe("");

  beginResizeHold();
  stop?.();
  expect(frame.style.width).toBe("");
  endResizeHold();
});
