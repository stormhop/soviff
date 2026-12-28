import type { Thread } from "./types";

const busy = ["starting", "running", "paused", "waiting_approval"];

export function chatStatus(thread: Pick<Thread, "status" | "needsDecision">): string {
  return thread.needsDecision && !busy.includes(thread.status) ? "needs" : thread.status;
}
