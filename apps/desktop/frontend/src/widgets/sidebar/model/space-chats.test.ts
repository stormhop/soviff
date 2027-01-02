import { expect, test } from "vitest";
import type { Space, Thread } from "../../../entities/session/model/generated";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { collectSpaceChats } from "./space-chats";

const space = (id: string): Space => ({ id, name: id, icon: "code", color: "blue" });
const thread = (id: string, workspaceId: string, status: string, extra: Partial<Thread> = {}) =>
  ({ id, workspaceId, status, title: id, updatedAt: "2026-01-01T00:00:00Z", ...extra }) as Thread;

test("groups chats by space and puts the ones that need you first", () => {
  const chats = collectSpaceChats({
    spaces: [space("work"), space("study")],
    projects: { api: { id: "api", spaceId: "work" } as Project, thesis: { id: "thesis", spaceId: "study" } as Project },
    workspaces: {
      a: { id: "a", projectId: "api" } as Workspace,
      t: { id: "t", projectId: "thesis" } as Workspace,
      old: { id: "old", projectId: "api", isArchived: true } as Workspace,
    },
    threads: [
      thread("idle", "a", "completed"),
      thread("closed", "a", "completed"),
      thread("closed result", "a", "completed", { unread: true }),
      thread("closed failure", "a", "failed", { unread: true }),
      thread("running", "a", "running"),
      thread("read failure", "a", "failed", { updatedAt: "2026-01-02T00:00:00Z" }),
      thread("new failure", "a", "failed", { unread: true }),
      thread("asks", "a", "running"),
      thread("archived", "old", "running"),
      thread("done", "t", "completed", { unread: true }),
    ],
    openChats: { a: new Set(["idle", "read failure", "new failure"]), t: new Set(["done"]) },
    waiting: new Map([["asks", "Which option?"]]),
  });
  expect(chats.get("work")?.map((chat) => [chat.thread.id, chat.state])).toEqual([
    ["asks", "needs"], ["new failure", "failed"], ["running", "working"], ["read failure", "idle"], ["idle", "idle"],
  ]);
  expect(chats.get("work")?.[0].question).toBe("Which option?");
  expect(chats.get("study")?.map((chat) => chat.state)).toEqual(["unread"]);
});
