// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSmoothStream } from "./smooth-stream";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps the scheduled frame when more text arrives and cancels it on completion", () => {
  const request = vi.fn<(frame: FrameRequestCallback) => number>().mockReturnValueOnce(1).mockReturnValue(2);
  const cancel = vi.fn();
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const view = renderHook(({ text, streaming }) => useSmoothStream(text, streaming), {
    initialProps: { text: "", streaming: true },
  });
  view.rerender({ text: "ab", streaming: true });
  view.rerender({ text: "abcdefghijklmnop", streaming: true });
  expect(request).toHaveBeenCalledTimes(1);
  expect(cancel).not.toHaveBeenCalled();
  act(() => request.mock.calls[0][0](0));
  expect(view.result.current).toBe("abcde");
  view.rerender({ text: "abcdefghijklmnop", streaming: false });
  expect(view.result.current).toBe("abcdefghijklmnop");
  expect(cancel).toHaveBeenCalledWith(2);
  view.unmount();
});

it("batches long responses but shows the completed text immediately", () => {
  const request = vi.fn<(frame: FrameRequestCallback) => number>().mockReturnValue(1);
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const text = "word ".repeat(2000);
  const view = renderHook(({ text, streaming }) => useSmoothStream(text, streaming), {
    initialProps: { text, streaming: true },
  });
  view.rerender({ text: text + "first", streaming: true });
  act(() => request.mock.calls[0][0](100));
  view.rerender({ text: text + "first second", streaming: true });
  act(() => request.mock.calls[1][0](116));
  expect(view.result.current).toBe(text + "first");
  view.rerender({ text: text + "first second", streaming: false });
  expect(view.result.current).toBe(text + "first second");
  view.unmount();
});
