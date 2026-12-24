import { api } from "../../../shared/api/client";
import { useThreadsStore } from "./threads-store";
import type { Thread } from "./types";

const defaultTitles = new Set(["", "New chat", "New thread"]);

export function isUntouchedChat(thread?: Pick<Thread, "title" | "status"> | null) {
  return !!thread && thread.status === "idle" && defaultTitles.has(thread.title);
}

export async function createChat(request: Record<string, unknown>) {
  const thread = await api<Thread>("chat/create", request);
  useThreadsStore.setState((state) => {
    if (!thread?.id || state.threadsById[thread.id]) return state;
    const ids = state.threadIdsByRepo[thread.repo] ?? [];
    return {
      threadsById: { ...state.threadsById, [thread.id]: thread },
      threadIdsByRepo: { ...state.threadIdsByRepo, [thread.repo]: [thread.id, ...ids] },
    };
  });
  return thread;
}
