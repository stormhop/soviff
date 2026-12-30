// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../shared/ui/tooltip";
import type { Task } from "./data";
import { ReviewDiscussion, type Thread } from "./ReviewDiscussion";
import type { Detail } from "./ReviewInbox";

const api = vi.hoisted(() => vi.fn());
vi.mock("../../shared/api/client", async (load) => ({ ...(await load<object>()), api }));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
afterEach(() => {
  cleanup();
  api.mockReset();
});

const now = Date.parse("2026-12-30T12:00:00Z");
const url = "https://gitlab.test/team/app/-/merge_requests/4";
const item = { provider: "GitLab", id: "!4", number: 4, url, repo: "team/app", author: "kim" } as Task;
const request = { provider: "GitLab", account: { siteId: "a" }, name: "team/app", offset: 4 };
const thread: Thread = {
  id: "t1", context: "Line 3", text: "", path: "src/a.ts", line: 3, resolved: true, resolvedBy: "Ann Lee", resolvedAt: "2026-12-30T11:00:00Z",
  messages: [
    { id: "42", url: url + "#note_42", author: "bot", name: "Review bot", role: "Developer", createdAt: "2026-12-30T10:00:00Z", awards: [], body: "**Fix** the branch\n\n<details><summary>Why</summary>\n\nBecause\n\n</details>" },
    { id: "43", url: url + "#note_43", author: "kim", name: "Kim", createdAt: "2026-12-30T11:00:00Z", awards: [], body: "Done in the last commit" },
  ],
};

function show(value: Thread, provider = "GitLab") {
  const client = new QueryClient();
  const key = ["review-inbox", "detail", { ...request, provider }, false];
  client.setQueryData(key, { comments: [value] });
  const view = render(
    <QueryClientProvider client={client}><TooltipProvider>
      <ReviewDiscussion thread={value} item={{ ...item, provider }} owner="kim" request={{ ...request, provider }} url={url} now={now} openCode={vi.fn()} ask={vi.fn()} />
    </TooltipProvider></QueryClientProvider>,
  );
  return { ...view, detail: () => client.getQueryData<Detail>(key) };
}

it("shows a resolved GitLab thread in full and keeps its replies folded", () => {
  const { container } = show(thread);
  expect(container.querySelector(".gl-note-resolved")?.textContent).toBe("Resolved 1 hour ago by Ann Lee");
  expect(screen.getByText("Fix").tagName).toBe("STRONG");
  expect(container.querySelector("details summary")?.textContent).toBe("Why");
  for (const text of ["Developer", "@bot", "src/a.ts:3"]) screen.getByText(text);
  expect(screen.queryByText("Done in the last commit")).toBeNull();
  const replies = screen.getByRole("button", { name: /1 reply/ });
  expect(replies.textContent).toContain("Last reply by Kim 1 hour ago");
  fireEvent.click(replies);
  screen.getByText("Done in the last commit");
  expect(screen.getByRole("button", { name: "Collapse replies" }).getAttribute("aria-expanded")).toBe("true");
});

it("keeps the replies of an open GitLab thread visible", () => {
  show({ ...thread, resolved: false, resolvedBy: undefined, resolvedAt: undefined });
  screen.getByText("Done in the last commit");
  expect(screen.getAllByRole("button", { name: "Resolve thread" })).toHaveLength(2);
});

it("updates a reaction in place", async () => {
  api.mockResolvedValue([{ name: "rocket", count: 1, mine: true }]);
  const { container, detail } = show(thread);
  fireEvent.click(within(container.querySelector<HTMLElement>(".gl-note")!).getByRole("button", { name: "Add reaction" }));
  fireEvent.click(await screen.findByRole("button", { name: ":rocket:" }));
  await waitFor(() => expect(detail()?.comments?.[0].messages?.[0].awards).toEqual([{ name: "rocket", count: 1, mine: true }]));
  expect(api).toHaveBeenCalledWith("hosted/inbox/reaction", expect.objectContaining({ entityId: "42", action: "add", id: "rocket" }));
  expect(detail()?.comments?.[0].messages?.[1].awards).toEqual([]);
});

it("keeps resolved GitHub conversations collapsed and names who resolved them", () => {
  show(thread, "GitHub");
  expect(screen.queryByText("Done in the last commit")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Expand discussion" }));
  screen.getByText("Done in the last commit");
  screen.getByText("marked this conversation as resolved");
});
