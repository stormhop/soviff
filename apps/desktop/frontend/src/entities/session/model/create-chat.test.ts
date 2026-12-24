import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../../shared/api/client";
import { createChat, isUntouchedChat } from "./create-chat";
import { useThreadsStore } from "./threads-store";

vi.mock("../../../shared/api/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../shared/api/client")>(),
  api: vi.fn(),
}));

afterEach(() => useThreadsStore.setState({ threadsById: {}, threadIdsByRepo: {} }));

it("knows a new chat before its history or event arrives", async () => {
  vi.mocked(api).mockResolvedValue({ id: "new", repo: "/repo", title: "New chat", status: "idle" });
  await createChat({ workspaceId: "main" });
  const state = useThreadsStore.getState();
  expect(isUntouchedChat(state.threadsById.new)).toBe(true);
  expect(state.threadIdsByRepo["/repo"]).toEqual(["new"]);
});

it("keeps loading chats that already have a conversation", () => {
  expect(isUntouchedChat({ title: "Fix login", status: "idle" })).toBe(false);
  expect(isUntouchedChat({ title: "New chat", status: "completed" })).toBe(false);
  expect(isUntouchedChat(undefined)).toBe(false);
});
