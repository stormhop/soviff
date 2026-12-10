import { Fragment } from "react";
import type { Thread } from "../../../entities/session/model/types";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { msg } from "../../../shared/i18n/use-translate";
import { SidebarStatus, sidebarState } from "./SidebarStatus";
import { TooltipContent } from "../../../shared/ui/tooltip";

export function WorkspacePreview({ workspace: w, name, threads }: { workspace: Workspace; name: string; threads: Thread[] }) {
  const checks = w.review?.checks;
  const totalChecks = checks ? checks.passed + checks.failed + checks.pending : 0;
  const review = w.review && [
    "#" + w.review.number,
    w.review.state,
    totalChecks && checks ? msg("{{passed}}/{{total}} checks", { passed: checks.passed, total: totalChecks }) : "",
  ].filter(Boolean).join(" · ");
  const rows = [
    ["Folder", w.path],
    ["Branch", w.branch],
    ["Base", w.baseRef],
    ["Comparison", w.comparisonBaseRef],
    ["Changed lines", w.added || w.deleted ? `+${w.added} −${w.deleted}` : ""],
    [w.review?.provider === "GitLab" ? "MR" : "PR", review],
    ["Linked items", w.linkedItems?.map(item => item.identifier || item.title || item.number).join(", ")],
    ["Agents", threads.map(t => t.provider).filter(Boolean).join(", ")],
  ];
  return (
    <TooltipContent variant="tab-preview" className="ws-preview" side="right" sideOffset={10} collisionPadding={8} showArrow={false}>
      <div className="flex items-center gap-2">
        <SidebarStatus state={sidebarState(w.status, w.isUnread || threads.some(thread => thread.unread && thread.status === "completed"))} />
        <strong className="truncate">{name}</strong>
        <span className="ws-kind" data-worktree={!w.isMain && w.kind === "worktree" || undefined}>
          {w.isMain ? msg("main folder") : w.kind === "worktree" ? msg("worktree") : msg("Folder")}
        </span>
      </div>
      <dl>{rows.map(([label, value]) => value && label && (
        <Fragment key={label}><dt>{msg(label)}</dt><dd>{value}</dd></Fragment>
      ))}</dl>
    </TooltipContent>
  );
}
