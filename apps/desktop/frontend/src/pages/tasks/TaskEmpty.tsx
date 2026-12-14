import { CircleAlert, ClipboardList, GitPullRequest, Search } from "lucide-react";
import { EmptyState } from "../../shared/ui/empty-state";

export function TaskEmpty({
  kind,
  title,
  description,
  action,
  onAction,
}: {
  kind: "issues" | "reviews" | "search" | "error";
  title: string;
  description: string;
  action?: string;
  onAction?: () => void;
}) {
  const icon = { issues: ClipboardList, reviews: GitPullRequest, search: Search, error: CircleAlert }[kind];
  return (
    <EmptyState
      data-task-empty={kind}
      icon={icon}
      title={title}
      description={description}
      action={action}
      onAction={onAction}
      tone={kind === "error" ? "alert" : "status"}
    />
  );
}
