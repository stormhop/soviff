// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import type { Activity } from "../../../../shared/api/activity";
import { useRouterStore } from "../../../../shared/router/hash-router";
import { expandInbox, groupActivity, initialFilter, leaveInbox, resetInbox, useInbox } from "./model";

function row(id: string, patch: Partial<Activity> = {}): Activity {
  return {
    id,
    threadId: "chat",
    workspaceId: "first",
    tabId: "chat:chat",
    kind: "completed",
    title: "Same title",
    body: "Agent finished a turn",
    createdAt: "2026-12-28T15:00:00Z",
    readAt: "2026-12-28T15:01:00Z",
    resolvedAt: "",
    ...patch,
  };
}
afterEach(() => leaveInbox(false));

it("folds consecutive read completions only within one chat and one hour", () => {
  const items = [
    row("a"),
    row("b"),
    row("c"),
    row("d", { readAt: "" }),
    row("e"),
    row("f", { kind: "failed" }),
    row("g"),
    row("h", { threadId: "different" }),
    row("i", { threadId: "different", workspaceId: "other" }),
    row("j", { threadId: "different", workspaceId: "other", createdAt: "2026-12-28T13:59:59Z" }),
  ];
  const grouped = groupActivity(items, new Set(), false);
  expect(grouped.map((g) => g.item.id)).toEqual(["a", "d", "e", "f", "g", "h", "i", "j"]);
  expect(grouped[0].count).toBe(3);
  expect(groupActivity(items, new Set(["a"]), false).map((g) => g.item)).toEqual(items);
  expect(groupActivity(items, new Set(), true).map((g) => g.item)).toEqual(items);
});

it("keeps the active event, filter, origin and boundary when changing views", () => {
  const route = { screen: "tasks" as const, source: "Jira" as const };
  useRouterStore.setState({ route });
  resetInbox({ ...initialFilter, sources: ["Jira"] });
  useInbox.setState({ anchor: "300:20" });
  expandInbox("key", 8);
  expect(useRouterStore.getState().route.screen).toBe("inbox");
  leaveInbox(true);
  expect(useRouterStore.getState().route).toEqual(route);
  expect(useInbox.getState()).toMatchObject({
    page: 8,
    selected: "key",
    anchor: "300:20",
    filter: { sources: ["Jira"] },
  });
  resetInbox();
  expect(useInbox.getState()).toMatchObject({ page: 1, anchor: "", filter: initialFilter, selected: "" });
});

it("returns a direct inbox visit to its own route", () => {
  useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "first" } });
  expandInbox("evt", 1);
  const recent = { screen: "tasks" as const, source: "GitHub" as const };
  useRouterStore.getState().navigate(recent);
  useRouterStore.getState().navigate({ screen: "inbox" });
  leaveInbox(false);
  expect(useRouterStore.getState().route).toEqual(recent);
});
