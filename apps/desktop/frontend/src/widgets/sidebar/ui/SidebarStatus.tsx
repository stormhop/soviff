import { agentState, anchorAgentSpinner } from "../../../shared/ui/agent-state-dot";
import { msg } from "../../../shared/i18n/use-translate";
import { chatStatus } from "../../../entities/session/model/chat-status";
import type { Thread } from "../../../entities/session/model/types";

const states = ["idle", "unread", "seen-failure", "working", "failed", "blocked", "needs"];

export function statusPriority(state?: string) {
  return states.indexOf(state ?? "idle");
}

export function sidebarState(status: string, unread?: boolean) {
  const state = agentState(status);
  if (state === "done" || state === "idle") return unread ? "unread" : "idle";
  return state;
}

export function topChatState(threads: readonly Pick<Thread, "status" | "needsDecision" | "unread">[]) {
  let top = "idle";
  let priority = 0;
  for (const thread of threads) {
    const state = sidebarState(chatStatus(thread), thread.unread);
    const next = statusPriority(state === "failed" && !thread.unread ? "seen-failure" : state);
    if (next > priority) [top, priority] = [state, next];
  }
  return top;
}

type Signal = Pick<Thread, "status" | "needsDecision" | "unread">;

const ongoing = ["needs", "blocked", "working"];

export function chatSignal(thread: Signal, listed = true, asks = false) {
  const state = asks ? "needs" : sidebarState(chatStatus(thread), thread.unread);
  if (ongoing.includes(state)) return state;
  return listed && thread.unread ? state : "idle";
}

export const strongerState = (a: string, b: string) => (statusPriority(b) > statusPriority(a) ? b : a);

export const groupState = (threads: readonly Signal[]) =>
  threads.reduce((top, thread) => strongerState(top, chatSignal(thread)), "idle");

export function SidebarStatus({ state = "idle" }: { state?: string }) {
  const labels: Record<string, string> = {
    idle: "Idle", working: "Working", needs: "Needs attention", blocked: "Blocked", failed: "Failed", unread: "Unread",
  };
  return (
    <span
      role="img"
      aria-label={msg(labels[state])}
      className="ws-dot"
      data-state={state}
      onAnimationStart={state === "working" ? anchorAgentSpinner : undefined}
    />
  );
}
