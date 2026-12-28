// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePatchHighlight } from "./use-patch-highlight";

const pending = { current: false };
const results = new Map<string, { content: string }[][]>();

vi.mock("./client", () => ({
  useHighlightedLines: (code: string) => {
    if (!code) return null;
    if (!results.has(code)) {
      if (pending.current) return null;
      results.set(code, code.split("\n").map((content) => [{ content }]));
    }
    return results.get(code)!;
  },
}));

afterEach(() => {
  cleanup();
  results.clear();
  pending.current = false;
});

const patch = (name: string) =>
  Array.from({ length: 900 }, (_, index) => ({ kind: index % 5 ? "context" : "del", text: name + index }) as const);

it("keeps visible lines highlighted while the next part of a long diff loads", () => {
  const lines = patch("line");
  const { result, rerender } = renderHook(() => usePatchHighlight(lines, "src/app.ts"));
  expect(result.current.tokens(201, "context")).toEqual([{ content: "line201" }]);
  pending.current = true;
  act(() => result.current.onVisibleIndex(200));
  expect(result.current.tokens(201, "context")).toEqual([{ content: "line201" }]);
  expect(result.current.tokens(205, "del")).toEqual([{ content: "line205" }]);
  expect(result.current.tokens(400, "del")).toBeUndefined();
  pending.current = false;
  rerender();
  expect(result.current.tokens(301, "context")).toEqual([{ content: "line301" }]);
});

it("does not reuse highlighting from another file", () => {
  const { result, rerender } = renderHook(({ lines }) => usePatchHighlight(lines, "src/app.ts"), {
    initialProps: { lines: patch("first") },
  });
  expect(result.current.tokens(1, "context")).toEqual([{ content: "first1" }]);
  pending.current = true;
  rerender({ lines: patch("second") });
  expect(result.current.tokens(1, "context")).toBeUndefined();
});
