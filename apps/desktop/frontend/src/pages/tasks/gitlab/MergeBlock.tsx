import { CircleCheckBig, CircleDashed, CircleSlash, LockKeyhole } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import type { Task } from "../data";
import { mergeBlock, type MergeCard } from "./merge-card";

export function MergeBlock({ card, task }: { card: MergeCard; task: Task }) {
  if (!["open", "opened", "draft"].includes(task.state.toLowerCase())) return null;
  const { state, reasons } = mergeBlock(card.merge);
  const [Icon, tone, label] =
    state === "blocked"
      ? ([CircleSlash, "failed", msg("Merge blocked")] as const)
      : state === "checking"
        ? ([CircleDashed, "muted", msg("Checking whether it can be merged")] as const)
        : ([CircleCheckBig, "success", msg("Ready to merge")] as const);
  return (
    <div className="gl-summary-row gl-merge-block" data-merge={state}>
      <span className="gl-state gl-icon" data-tone={tone}>
        <Icon aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <b>{label}</b>
        {!!reasons.length && (
          <ul>
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
        {card.merge.autoMerge && <p>{msg("Merges automatically when all checks pass")}</p>}
        {!card.merge.allowed && (
          <p className="gl-merge-permission">
            <LockKeyhole aria-hidden="true" />
            {msg("You cannot merge into {{branch}}", { branch: task.targetBranch || msg("this branch") })}
          </p>
        )}
      </div>
    </div>
  );
}
