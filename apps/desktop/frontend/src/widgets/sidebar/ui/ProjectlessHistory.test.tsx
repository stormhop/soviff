// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Thread } from "../../../entities/session/model/types";
import { queryClient } from "../../../shared/api/query-client";
import { useRouterStore } from "../../../shared/router/hash-router";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { ProjectlessHistory } from "./ProjectlessHistory";

vi.mock("../../../shared/api/client", () => ({ api: vi.fn(async () => []) }));

const reveal = vi.fn();
const chat = (id: string, minute: number) =>
  ({ id, repo: "", title: id, status: "completed", updatedAt: `2026-12-29T10:${minute}:00Z` }) as Thread;
const view = (...chats: Thread[]) => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <ProjectlessHistory
        threads={Object.fromEntries(chats.map((item) => [item.id, item]))}
        now={Date.parse("2026-12-29T12:00:00Z")}
      />
    </TooltipProvider>
  </QueryClientProvider>
);

beforeEach(() => {
  Element.prototype.scrollIntoView = reveal;
  reveal.mockClear();
  useRouterStore.setState({ route: { screen: "projectless", threadId: "first" } });
});
afterEach(cleanup);

it("scrolls to a chat when it opens and leaves the list alone when another chat updates", () => {
  const { rerender } = render(view(chat("first", 30), chat("second", 20)));
  expect(reveal).toHaveBeenCalledTimes(1);
  rerender(view(chat("first", 30), chat("second", 40)));
  expect(screen.getAllByText(/^(first|second)$/).map((node) => node.textContent)).toEqual(["second", "first"]);
  expect(reveal).toHaveBeenCalledTimes(1);
  useRouterStore.setState({ route: { screen: "projectless", threadId: "second" } });
  rerender(view(chat("first", 30), chat("second", 41)));
  expect(reveal).toHaveBeenCalledTimes(2);
});
