import { Circle, CircleCheck, CircleDot, CirclePause, GitPullRequest } from "lucide-react";
import type { WorkspaceBoardStatus } from "../model/workspace-statuses";

const icons = { circle: Circle, dot: CircleDot, progress: CirclePause, review: CircleCheck, done: CircleCheck, pull: GitPullRequest };
export const statusColors = {
  neutral: "var(--muted-foreground)",
  amber: "var(--status-warning)",
  green: "var(--status-success)",
  sand: "var(--board-sand)",
  blue: "var(--agent-working)",
  violet: "var(--status-merged)",
  rose: "var(--board-rose)",
};

export function statusColor(status: WorkspaceBoardStatus) {
  return statusColors[status.color as keyof typeof statusColors] ?? statusColors.neutral;
}

export function WorkspaceStatusIcon({ status }: { status: WorkspaceBoardStatus }) {
  const Icon = icons[status.icon as keyof typeof icons] ?? CircleDot;
  return <Icon className="size-3.5 shrink-0" style={{ color: statusColor(status) }} />;
}
