// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Activity } from "../../../../shared/api/activity";
import { queryClient, queryKeys } from "../../../../shared/api/query-client";
import { TooltipProvider } from "../../../../shared/ui/tooltip";
import { EventRow } from "./EventRow";
import { eventSummary } from "./EventParts";

const base: Activity = {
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

function show(item = base, groupCount = 1) {
  const props = {
    item,
    context: item.item ?? "",
    now: Date.parse("2026-12-28T12:26:00Z"),
    selected: false,
    picked: false,
    picking: false,
    groupCount,
    expanded: false,
    onOpen: vi.fn(),
    onTogglePick: vi.fn(),
    onToggleRead: vi.fn(),
    onClear: vi.fn(),
    onFold: vi.fn(),
  };
  render(
    <TooltipProvider>
      <div role="list">
        <EventRow {...props} />
      </div>
    </TooltipProvider>,
  );
  return props;
}

afterEach(cleanup);

it("shows the title first and the transition with the Jira key below it", () => {
  show();
  const row = document.querySelector('[data-activity-inbox-key="service:issue:1"]');
  expect(row?.getAttribute("data-inbox-unread")).toBe("true");
  expect(row?.querySelector(".inbox-row-heading .inbox-row-title")?.textContent).toBe("Slow processing in the event queue");
  expect(screen.getByText("Waiting for release → Closed")).toBeTruthy();
  expect(row?.querySelector(".inbox-event-place")?.textContent).toBe("APP-20418");
});

it("keeps the same structure after an event is read", () => {
  const shape = () => [...document.querySelectorAll(".inbox-row-content *")]
    .map((el) => el.getAttribute("class") ?? el.tagName)
    .filter((name) => name !== "inbox-new-dot");
  for (const item of [base, { ...base, kind: "completed", service: undefined, item: undefined, provider: "codex" }]) {
    show(item);
    const unread = shape();
    cleanup();
    show({ ...item, readAt: "2026-12-28T12:10:00Z" });
    expect(shape()).toEqual(unread);
    cleanup();
  }
});

it("routes row, selection, read, clear and repeat controls to their callbacks", () => {
  const props = show(
    { ...base, kind: "service.comment", body: "Please check the latest example", item: "APP-20418", count: 2 },
    2,
  );
  fireEvent.click(screen.getByRole("button", { name: /Slow processing/ }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Mark as read" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  fireEvent.click(screen.getByRole("button", { name: "Show repeated events" }));
  expect(props.onOpen).toHaveBeenCalledWith(props.item);
  expect(props.onTogglePick).toHaveBeenCalledWith(props.item.id, false);
  expect(props.onToggleRead).toHaveBeenCalledWith(props.item);
  expect(props.onClear).toHaveBeenCalledWith(props.item.id);
  expect(props.onFold).toHaveBeenCalledWith(props.item.id);
});

it("does not offer bulk selection or clearing for a waiting question", () => {
  const props = show({
    ...base,
    kind: "question",
    body: "Should this retry on every cancellation?",
    service: undefined,
    provider: "Codex",
    item: undefined,
  });
  expect(screen.getByText("Should this retry on every cancellation?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Slow processing/ }));
  expect(props.onOpen).toHaveBeenCalledWith(props.item);
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Mark as read" })).toBeNull();
});

it("uses the existing service wording for counts and event kinds", () => {
  expect(eventSummary({ ...base, kind: "service.comment", count: 2 })).toContain("2");
});

it("names the agent the way the rest of the app does", () => {
  show({ ...base, kind: "failed", service: undefined, item: undefined, provider: "claude" });
  expect(document.querySelector(".inbox-row .sr-only")?.textContent).toBe("Claude");
  cleanup();
  queryClient.setQueryData(queryKeys.providers(), [{ id: "acp-1234", name: "Kimi", kind: "acp" }]);
  show({ ...base, kind: "failed", service: undefined, item: undefined, provider: "acp-1234" });
  expect(document.querySelector(".inbox-row .sr-only")?.textContent).toBe("Kimi");
  queryClient.clear();
});
