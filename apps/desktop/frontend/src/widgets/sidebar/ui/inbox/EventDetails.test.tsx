// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { Activity } from "../../../../shared/api/activity";
import { EventDetails } from "./EventDetails";

const apiMock = vi.fn();

vi.mock("../../../../shared/api/client", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

const selected: Activity = {
  id: "service:issue:1",
  workspaceId: "workspace-1",
  threadId: "",
  tabId: "",
  kind: "service.status",
  title: "Slow processing in the event queue",
  body: "Waiting for release → Closed",
  createdAt: "2026-12-28T12:00:00Z",
  readAt: "",
  resolvedAt: "",
  service: "Jira",
  item: "APP-20418",
  actor: "Alex Volkov",
};

function show(item: Activity | undefined = selected, empty = false) {
  const current = empty ? undefined : item;
  const props = {
    item: current,
    context: current?.item ?? "",
    canPrev: true,
    canNext: false,
    onMove: vi.fn(),
    onLaunch: vi.fn(),
    onRelated: vi.fn(),
    onToggleRead: vi.fn(),
    onClear: vi.fn(),
    onBack: vi.fn(),
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EventDetails {...props} />
    </QueryClientProvider>,
  );
  return props;
}

afterEach(() => {
  cleanup();
  apiMock.mockReset();
});

it("loads related history by selected event id and opens a related entry", async () => {
  const related: Activity = {
    ...selected,
    id: "service:issue:2",
    kind: "service.comment",
    body: "Checked on the test environment",
    actor: "Anna Bell",
  };
  apiMock.mockResolvedValue([related]);
  const props = show();
  expect(await screen.findByText("Checked on the test environment")).toBeTruthy();
  expect(apiMock).toHaveBeenCalledWith("activity/related", { id: selected.id }, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole("button", { name: /Anna Bell/ }));
  expect(props.onRelated).toHaveBeenCalledWith(related);
});

it("keeps unanswered requests actionable and hides read and clear actions", () => {
  const question = {
    ...selected,
    id: "approval:question-1",
    kind: "question",
    service: undefined,
    provider: "Codex",
    item: undefined,
    body: "Should this retry on every cancellation?",
  };
  apiMock.mockResolvedValue([]);
  show(question);
  expect(screen.getByRole("button", { name: "Open chat" })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Your answer" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Mark as read" })).toBeNull();
});

it("shows a retry control when related history fails", async () => {
  apiMock.mockRejectedValueOnce(new Error("offline"));
  const props = show();
  expect(await screen.findByRole("alert")).toBeTruthy();
  apiMock.mockResolvedValueOnce([]);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(props.onBack).not.toHaveBeenCalled();
});

it("shows an empty state without an event", () => {
  show(undefined, true);
  expect(screen.getByText("Select an event")).toBeTruthy();
  expect(apiMock).not.toHaveBeenCalled();
});
