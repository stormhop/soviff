import { useLanguage } from "../i18n/language";
import { msg } from "../i18n/use-translate";
import { memo } from "react";
import { CircleCheck, CircleHelp, LoaderCircle } from "lucide-react";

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
export const AgentStateDot = memo(function AgentStateDot({ status }: { status?: string }) {
  useLanguage();
  if (!status) return null;
  const state = agentState(status);
  return (
    <span role="img" aria-label={msg(labels[state])} className={"ws-state " + state}>
      {state === "working" ? (
        <LoaderCircle size={12} />
      ) : state === "needs" ? (
        <CircleHelp size={13} />
      ) : state === "done" ? (
        <CircleCheck size={11} />
      ) : (
        <i />
      )}
    </span>
  );
});
