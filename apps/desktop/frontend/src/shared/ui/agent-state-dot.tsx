import { useLanguage } from "../i18n/language";
import { msg } from "../i18n/use-translate";
import { memo, type AnimationEvent } from "react";
import { CircleCheck, MessageCircleQuestion } from "lucide-react";
import { cn } from "../lib/utils";

const labels = {
  working: "Working",
  needs: "Needs attention",
  failed: "Failed",
  blocked: "Blocked",
  done: "Done",
  idle: "Idle",
};
export function agentState(status: string): keyof typeof labels {
  switch (status) {
    case "starting":
    case "running":
    case "working":
      return "working";
    case "waiting_approval":
    case "paused":
    case "needs":
      return "needs";
    case "error":
    case "failed":
      return "failed";
    case "blocked":
      return "blocked";
    case "completed":
    case "done":
      return "done";
    default:
      return "idle";
  }
}

export function anchorAgentSpinner(event: AnimationEvent<HTMLElement>) {
  if (event.animationName !== "agent-spinner-rotate") return;
  const el = event.target;
  if (!(el instanceof Element) || typeof el.getAnimations !== "function") return;
  const animation = el
    .getAnimations()
    .find((candidate) => "animationName" in candidate && candidate.animationName === "agent-spinner-rotate");
  if (animation) animation.startTime = 0;
}

export function AgentWorkingSpinner({ className }: { className?: string }) {
  return (
    <span
      data-agent-spinner=""
      onAnimationStart={anchorAgentSpinner}
      className={cn(
        "agent-working-spinner block rounded-full border-2 border-status-warning border-t-transparent motion-reduce:border-t-status-warning",
        className,
      )}
    />
  );
}

export const AgentStateDot = memo(function AgentStateDot({
  status,
  size = "sm",
  className,
}: {
  status?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  useLanguage();
  if (!status) return null;
  const state = agentState(status);
  const box = size === "md" ? "h-3 w-3" : "h-2.5 w-2.5";
  const inner = size === "md" ? "size-2" : "size-1.5";
  const icon = size === "md" ? "size-3" : "size-2.5";
  return (
    <span
      role="img"
      aria-label={msg(labels[state])}
      data-agent-state={state}
      className={cn("inline-flex shrink-0 items-center justify-center", box, className)}
    >
      {state === "working" ? (
        <AgentWorkingSpinner className={inner} />
      ) : state === "needs" || state === "blocked" ? (
        <MessageCircleQuestion aria-hidden="true" className={cn("text-agent-question", icon)} />
      ) : state === "done" ? (
        <CircleCheck aria-hidden="true" className={cn("text-status-success-text", icon)} />
      ) : (
        <span
          className={cn(
            "block rounded-full",
            inner,
            state === "failed" ? "bg-destructive" : "bg-muted-foreground/40",
          )}
        />
      )}
    </span>
  );
});
