import { describe, expect, it } from "vitest";
import type { Thread } from "../../../entities/session/model/types";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { groupChats } from "./chat-groups";

const projects = {
  atlas: { id: "atlas", displayName: "Atlas" },
  hidden: { id: "hidden", displayName: "Hidden", hiddenAt: "2026-12-01T00:00:00Z" },
} as unknown as Record<string, Project>;
const workspaces = {
  main: { id: "main", projectId: "atlas", displayName: "Atlas", branch: "main" },
  search: { id: "search", projectId: "atlas", displayName: "Search", branch: "feature/search" },
  gone: { id: "gone", projectId: "hidden", displayName: "Hidden", branch: "main" },
} as unknown as Record<string, Workspace>;
const chat = (id: string, status: string, workspaceId = "main", day = "01") =>
  ({ id, title: id, status, workspaceId, updatedAt: `2026-12-${day}T00:00:00Z` }) as unknown as Thread;
const ids = (threads: Thread[], query = "", workers: string[] = []) =>
  groupChats(threads, workspaces, projects, new Set(workers), query)
    .map((group) => [group.id, ...group.threads.map((thread) => thread.id)]);

describe("groupChats", () => {
  it("puts chats waiting for the user first and sorts each group by activity", () => {
    expect(ids([
      chat("older", "completed", "main", "02"),
      chat("newer", "failed", "search", "05"),
      chat("running", "running"),
      chat("question", "waiting_approval"),
    ])).toEqual([["needs", "question"], ["working", "running"], ["recent", "newer", "older"]]);
  });

  it("lifts unread failures above running chats", () => {
    expect(ids([chat("running", "running"), { ...chat("broken", "failed"), unread: true }, chat("seen", "failed")]))
      .toEqual([["failed", "broken"], ["working", "running"], ["recent", "seen"]]);
  });

  it("skips empty, archived and hidden chats", () => {
    expect(ids([chat("empty", "idle"), { ...chat("archived", "completed"), archived: true }, chat("hidden", "completed", "gone")])).toEqual([]);
  });

  it("shows a team worker only when it needs an answer", () => {
    expect(ids([chat("busy", "running"), chat("asks", "waiting_approval")], "", ["busy", "asks"])).toEqual([["needs", "asks"]]);
  });

  it("searches by title, project and branch", () => {
    const threads = [chat("parser", "completed"), chat("index", "completed", "search")];
    expect(ids(threads, "feature/")).toEqual([["recent", "index"]]);
    expect(ids(threads, "PARSER")).toEqual([["recent", "parser"]]);
    expect(ids(threads, "atlas")).toEqual([["recent", "parser", "index"]]);
  });
});
