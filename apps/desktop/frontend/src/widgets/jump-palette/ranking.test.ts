import { expect, it } from "vitest";
import {
  freezeRecent,
  visibleRecent,
  rankTargets,
  recentTargets,
  type Target,
} from "./ranking";
const row = (id: string, title: string, detail = "", time = 0): Target => ({
  id,
  title,
  detail,
  section: "Open Tabs",
  kind: "agent-session",
  time,
});
it("prefers visible title evidence to a workspace name, breaking ties by activity", () => {
  const results = rankTargets(
    [
      row("scope", "Refactor", "Runtime"),
      row("old", "Runtime", "", 1),
      row("new", "Runtime", "", 2),
    ],
    "runtime",
  );
  expect(results.map((r) => r.id)).toEqual(["new", "old", "scope"]);
  expect(results[0].ranges).toEqual([{ start: 0, end: 7 }]);
});
it("puts the current space first in search and recent sessions", () => {
  const rows = [
    { ...row("elsewhere", "Runtime", "", 9), outside: true, status: "waiting_approval" },
    row("here", "Notes", "Runtime", 1),
  ];
  expect(rankTargets(rows, "runtime").map((r) => r.id)).toEqual(["here", "elsewhere"]);
  expect(recentTargets(rows).map((r) => r.id)).toEqual(["here", "elsewhere"]);
});
it("keeps review sigils and numbers exact", () => {
  const rows = ["#123", "!123", "#1234"].map((id) => ({
    ...row(id, "Work"),
    reviews: [id],
  }));
  expect(rankTargets(rows, "#123").map((r) => r.id)).toEqual(["#123"]);
});
it("accepts a single typo and queries spanning fields", () => {
  expect(
    rankTargets([row("a", "Keyboard", "Orion")], "keyboarf Orion"),
  ).toHaveLength(1);
});
it("orders recent sessions by attention and activity and skips the current idle tab", () => {
  const rows = [
    "idle",
    "running",
    "completed",
    "waiting_approval",
    "completed",
  ].map((status, i) => ({ ...row(String(i), "chat", "", i), status }));
  expect(
    recentTargets([{ ...rows[0], active: true }, ...rows.slice(1)]).map(
      (t) => t.id,
    ),
  ).toEqual(["3", "4", "2", "1"]);
});
it("freezes digit targets while rendering live status values and dropping removed rows", () => {
  const before = Array.from({ length: 8 }, (_, i) =>
    row(String(i), "chat", "", i),
  );
  const order = freezeRecent(before);
  const updated = before
    .filter((t) => t.id !== "0")
    .map((t) => ({ ...t, status: t.id === "2" ? "waiting_approval" : "idle" }));
  const visible = visibleRecent(order, new Map(updated.map((t) => [t.id, t])));
  expect(visible.slice(0, 6).map((t) => t.id)).toEqual([
    "7",
    "6",
    "5",
    "4",
    "3",
    "2",
  ]);
  expect(visible[5].status).toBe("waiting_approval");
  expect(recentTargets(updated)[0].id).toBe("2");
});
