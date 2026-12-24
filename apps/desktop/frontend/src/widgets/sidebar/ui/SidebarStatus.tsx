import { agentState, anchorAgentSpinner } from "../../../shared/ui/agent-state-dot";
import { msg } from "../../../shared/i18n/use-translate";

const states = ["idle", "unread", "failed", "working", "blocked", "needs"];

export function statusPriority(state?: string) {
  return states.indexOf(state ?? "idle");
}

export function sidebarState(status: string, unread?: boolean) {
  const state = agentState(status);
  if (state === "done" || state === "idle") return unread ? "unread" : "idle";
  return state;
}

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
