import { CircleCheck, CirclePause, Pause, Pencil, Play, Target, TriangleAlert, X, type LucideIcon } from "lucide-react";
import type { ThreadGoal } from "../../../entities/session/model/generated";
import { msg } from "../../../shared/i18n/use-translate";
import { useLanguage } from "../../../shared/i18n/language";
import { Hint } from "../../../shared/ui/Hint";
import { formatTurnDuration } from "../transcript/lib/agent-cycle";

export type GoalAction = "resume" | "pause" | "clear" | "edit";

type GoalState = "working" | "complete" | "blocked" | "limited" | "paused";

const looks: Record<GoalState, { icon: LucideIcon; label: string }> = {
  working: { icon: Target, label: "Working toward the goal" },
  complete: { icon: CircleCheck, label: "Goal complete" },
  blocked: { icon: TriangleAlert, label: "The goal needs your input" },
  limited: { icon: TriangleAlert, label: "The goal stopped at a limit" },
  paused: { icon: CirclePause, label: "Goal paused" },
};

export function goalState(goal: ThreadGoal, running: boolean): GoalState {
  if (goal.status === "complete") return "complete";
  if (running && goal.status === "active") return "working";
  if (goal.status === "blocked") return "blocked";
  if (goal.status === "usageLimited" || goal.status === "budgetLimited") return "limited";
  return "paused";
}

export function GoalStrip({
  goal,
  running,
  clearWhileRunning,
  readOnly,
  disabled,
  onAction,
}: {
  goal: ThreadGoal;
  running: boolean;
  clearWhileRunning: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  onAction: (action: GoalAction) => void;
}) {
  const language = useLanguage();
  const state = goalState(goal, running);
  const { icon: Icon, label } = looks[state];
  const usage = [
    goal.timeUsedSeconds ? formatTurnDuration(goal.timeUsedSeconds) : "",
    goal.tokensUsed
      ? msg("{{count}} tokens", {
          count: new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 }).format(goal.tokensUsed),
        })
      : "",
  ].filter(Boolean);
  const actions: { id: GoalAction; label: string; icon: LucideIcon }[] = [];
  if (!readOnly) {
    if (running && goal.status === "active") actions.push({ id: "pause", label: msg("Pause goal"), icon: Pause });
    if (!running && state !== "complete") {
      actions.push({ id: "resume", label: msg("Resume goal"), icon: Play });
      actions.push({ id: "edit", label: msg("Edit goal"), icon: Pencil });
    }
    if (!running || clearWhileRunning) actions.push({ id: "clear", label: msg("Clear goal"), icon: X });
  }
  return (
    <div className="chat-banner goal-strip" data-goal={state} role="status">
      <Icon aria-hidden="true" className="goal-strip-icon" />
      <span className="goal-strip-label">{msg(label)}</span>
      <Hint label={goal.objective}>
        <span className="goal-strip-objective">{goal.objective}</span>
      </Hint>
      {!!usage.length && <span className="goal-strip-usage">{usage.join(" · ")}</span>}
      {!!actions.length && (
        <span className="goal-strip-actions">
          {actions.map((action) => (
            <Hint key={action.id} label={action.label}>
              <button type="button" aria-label={action.label} disabled={disabled} onClick={() => onAction(action.id)}>
                <action.icon />
              </button>
            </Hint>
          ))}
        </span>
      )}
    </div>
  );
}
