import { expect, it } from "vitest";
import {
  mergeSessions,
  groupSessions,
  splitHistoryRows,
  type AgentSession,
  type ChatHit,
} from "./session-library";

const chat: ChatHit = {
  id: "chat-a",
  workspaceId: "owner",
  folder: "/code/atlas",
  title: "Audit search",
  updatedAt: "2026-12-11T12:13:00Z",
  createdAt: "2026-12-11T12:12:00Z",
  preview: "Find slow queries",
  provider: "codex",
  model: "model",
  hasMessages: true,
  open: false,
};
const session: AgentSession = {
  id: "remote-a",
  agent: "codex",
  title: chat.title,
  cwd: chat.folder,
  path: "/sessions/a.jsonl",
  messages: 2,
  preview: chat.preview,
  createdAt: chat.createdAt,
  updatedAt: chat.updatedAt,
  chatId: chat.id,
  workspaceId: chat.workspaceId,
};
const owners = { owner: { projectId: "atlas" } };

it("groups history by calendar day and lists search results without groups", () => {
  const now = new Date(2026, 11, 24, 9);
  const at = (days: number, hour = 23) => new Date(2026, 11, 24 - days, hour).toISOString();
  const list = [["a", at(0, 1)], ["b", at(1)], ["c", at(3)], ["d", at(20)], ["e", at(90)]].map(
    ([id, updatedAt]) => ({ ...chat, id, updatedAt }),
  );
  const rows = mergeSessions(list, [], [], "", owners, "");
  const display = (query: string, collapsed = new Set<string>()) => groupSessions(
    rows,
    { group: "date", disk: false, hideEmpty: false, agents: null, sort: "updated", searchSort: "newest" },
    {}, {}, [], collapsed, query, now,
  );
  expect(display("").map((row) => row.kind === "group" ? row.label : row.key)).toEqual([
    "Today", "chat:a", "Yesterday", "chat:b", "Previous 7 days", "chat:c", "Previous 30 days", "chat:d", "Earlier", "chat:e",
  ]);
  expect(display("", new Set(["date:Today"]))).toHaveLength(9);
  expect(display("Audit")).toEqual(rows);
});

it("keeps a linked transcript accessible on a single chat in its owning project", () => {
  const rows = mergeSessions([chat], [session], [], "", owners, "");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    kind: "chat",
    disk: session,
    projectId: "atlas",
    workspaceId: "owner",
  });
});

it("keeps open and closed chats in distinct history groups", () => {
  const open = { ...chat, id: "open", open: true };
  const archived = { ...chat, id: "archived", open: false, archived: true };
  const closed = { ...chat, id: "closed", open: false };
  const rows = mergeSessions([open, archived, closed], [], [], "", owners, "");
  const sections = splitHistoryRows(rows);
  const updated = splitHistoryRows(rows, new Map([["closed", "owner"], ["archived", "owner"]]));
  expect(updated.open.map(row => row.key)).toEqual(["chat:closed"]);
  expect(updated.closed.map(row => row.key)).toEqual(["chat:open", "chat:archived"]);
  expect(sections.open.map((row) => row.key)).toEqual(["chat:open"]);
  expect(sections.closed.map((row) => row.key)).toEqual(["chat:archived", "chat:closed"]);
  const grouped = groupSessions(
    sections.open,
    { group: "date", disk: false, hideEmpty: false, agents: null, sort: "updated", searchSort: "newest" },
    {}, {}, [], new Set(), "", new Date(2026, 11, 24), "session-state:open:",
  );
  expect(grouped.find((row) => row.kind === "group")?.key).toContain("session-state:open:");
});

it("keeps separate files addressable even when two transcripts share an ID", () => {
  const copy = { ...session, path: "/sessions/b.jsonl" };
  const rows = mergeSessions([chat], [session, copy], [], "", owners, "");
  expect(rows).toHaveLength(2);
  expect(rows[1]).toMatchObject({ kind: "agent", session: copy });
  const disk = mergeSessions([], [session, copy], [], "", owners, "audit");
  expect(new Set(disk.map((r) => r.key)).size).toBe(2);
  expect(disk[0]).toMatchObject({ projectId: "atlas", relevance: 2 });
});
