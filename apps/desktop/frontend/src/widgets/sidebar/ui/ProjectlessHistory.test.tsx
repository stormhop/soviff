// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { Thread } from "../../../entities/session/model/types";
import { queryClient } from "../../../shared/api/query-client";
import { useProjectlessSidebarData } from "./ProjectlessHistory";

vi.mock("../../../shared/api/client", () => ({ api: vi.fn(async () => []) }));

const chat = (id: string, minute: number) =>
  ({ id, repo: "", title: id, status: "completed", updatedAt: `2026-12-29T10:${minute}:00Z` }) as Thread;
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

afterEach(cleanup);

it("sorts chats by activity and keeps one date label at the start of each group", () => {
  const { result, rerender } = renderHook(
    ({ threads }: { threads: Record<string, Thread> }) => useProjectlessSidebarData(threads, Date.parse("2026-12-29T12:00:00Z")),
    { initialProps: { threads: { first: chat("first", 30), second: chat("second", 20) } }, wrapper },
  );
  expect(result.current.items.map((row) => [row.chat.id, row.header])).toEqual([["first", "Today"], ["second", ""]]);
  rerender({ threads: { first: chat("first", 30), second: chat("second", 40) } });
  expect(result.current.items.map((row) => row.chat.id)).toEqual(["second", "first"]);
  expect(result.current.items.map((row) => row.header)).toEqual(["Today", ""]);
});
