import { LoaderCircle } from "lucide-react";
import { msg, useTranslate } from "../../../shared/i18n/use-translate";
import { Bone } from "../../../shared/ui/skeleton";
import "./jira.css";

export function JiraProgress({ active }: { active: boolean }) {
  const { msg } = useTranslate();
  return active ? <div className="jira-progress" role="progressbar" aria-label={msg("Loading…")}><i /></div> : null;
}

export const BusyIcon = () => <LoaderCircle className="animate-spin" aria-hidden="true" />;

export function JiraBoardSkeleton({ names }: { names?: readonly string[] }) {
  const columns = names?.length ? names : ["", "", "", "", ""];
  return (
    <div className="jira-board jira-board-skeleton loading-cue" role="status" aria-label={msg("Loading…")}>
      <div className="jira-board-grid" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(208px, 1fr))`, minWidth: columns.length * 218 - 10 }}>
        {columns.map((name, index) => <div key={index} className="jira-column-head">{name ? <span className="truncate">{name}</span> : <Bone className="my-0.5 h-3 w-24" />}</div>)}
        {columns.map((_, index) => (
          <div key={index} className="jira-cell">
            {Array.from({ length: [3, 2, 3, 1, 2][index % 5] }, (_, card) => (
              <div key={card} className="jira-card">
                <Bone className="h-2.5 w-16" />
                <Bone className="h-3 w-full" />
                <Bone className="h-3 w-3/5" />
                <Bone className="mt-1 h-4 w-12" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
