import { CircleCheckBig, CircleDashed, CircleSlash, LockKeyhole } from "lucide-react";
import { msg as en } from "../../../shared/i18n/english";
import type { Task } from "../data";
import { mergeBlock, type MergeCard } from "./merge-card";

export function MergeBlock({ card, task }: { card: MergeCard; task: Task }) {
  if (!["open", "opened", "draft"].includes(task.state.toLowerCase())) return null;
  const { state, reasons } = mergeBlock(task.state.toLowerCase() === "draft" ? { ...card.merge, status: "draft_status" } : card.merge);
  const restricted = state === "ready" && !card.merge.allowed;
  const [Icon, tone, label] =
    restricted ? ([LockKeyhole, "muted", en("Merge checks passed")] as const) : state === "blocked"
      ? ([CircleSlash, "failed", en("Merge blocked")] as const)
      : state === "checking"
        ? ([CircleDashed, "muted", en("Checking whether it can be merged")] as const)
        : ([CircleCheckBig, "success", en("Ready to merge")] as const);
  return (
    <div className="gl-summary-row gl-merge-block" data-merge={restricted ? "restricted" : state}>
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
        {card.merge.autoMerge && <p>{en("Merges automatically when all checks pass")}</p>}
        {!card.merge.allowed && (
          <p className="gl-merge-permission">
            {!restricted && <LockKeyhole aria-hidden="true" />}
            {en("You cannot merge into {{branch}}", { branch: task.targetBranch || en("this branch") })}
          </p>
        )}
      </div>
    </div>
  );
}
