import { CircleAlert, ClipboardList, GitPullRequest, Search } from "lucide-react";
import { Button } from "../../shared/ui/button";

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
  const Icon = { issues: ClipboardList, reviews: GitPullRequest, search: Search, error: CircleAlert }[kind];
  return (
    <div className="flex min-h-0 flex-1 overflow-auto px-6 py-6" data-task-empty={kind}>
      <div
        className="m-auto flex max-w-sm flex-col items-center pb-[5vh] text-center"
        role={kind === "error" ? "alert" : "status"}
      >
        <div className="mb-4 grid size-12 place-items-center rounded-2xl border border-border bg-muted/50 text-muted-foreground">
          <Icon className="size-6" strokeWidth={1.6} />
        </div>
        <h2 className="text-heading font-semibold">{title}</h2>
        <p className="mt-1.5 text-ui leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          {description}
        </p>
        {action && onAction && (
          <Button className="mt-4" size="sm" variant="outline" onClick={onAction}>
            {action}
          </Button>
        )}
      </div>
    </div>
  );
}
