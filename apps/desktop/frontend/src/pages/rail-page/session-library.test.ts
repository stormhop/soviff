import { expect, it } from "vitest";
import {
  mergeSessions,
  groupSessions,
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

it("keeps the depth limit in a flat history and searches older sessions too", () => {
  const rows = mergeSessions([chat, { ...chat, id: "chat-b" }], [], [], "", owners, "");
  const display = (query: string) => groupSessions(
    rows,
    { group: "none", depth: 1, hideEmpty: false, agents: null, sort: "updated", searchSort: "newest" },
    {}, {}, [], new Set(), query,
  );
  expect(display("")).toEqual(rows.slice(0, 1));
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

it("keeps separate files addressable even when two transcripts share an ID", () => {
  const copy = { ...session, path: "/sessions/b.jsonl" };
  const rows = mergeSessions([chat], [session, copy], [], "", owners, "");
  expect(rows).toHaveLength(2);
  expect(rows[1]).toMatchObject({ kind: "agent", session: copy });
  const disk = mergeSessions([], [session, copy], [], "", owners, "audit");
  expect(new Set(disk.map((r) => r.key)).size).toBe(2);
  expect(disk[0]).toMatchObject({ projectId: "atlas", relevance: 2 });
});
