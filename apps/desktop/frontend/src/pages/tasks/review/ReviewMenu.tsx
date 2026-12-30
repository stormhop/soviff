import { useState } from "react";
import { CircleCheck, CircleDashed, Ellipsis, ExternalLink, Link2, LoaderCircle, Pencil, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { reportError } from "../../../shared/api/activity";
import { msg as en } from "../../../shared/i18n/english";
import { copyText } from "../../../shared/lib/clipboard";
import { Button } from "../../../shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../shared/ui/dropdown-menu";
import { browse, type Task } from "../data";
import { EditDialog, type MergeSettings } from "../gitlab/MergeSettings";
import type { ReviewRequest } from "../ReviewInbox";
import { useReviewCommand } from "./review-actions";

export function ReviewMenu({ request, task, settings, refreshing, onRefresh }: {
  request: ReviewRequest;
  task: Task;
  settings?: MergeSettings;
  refreshing: boolean;
  onRefresh?: () => void;
}) {
  const [editing, edit] = useState(false);
  const action = useReviewCommand(request);
  const disabled = action.busy || !task.headSha;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-toolbar" variant="ghost-muted" aria-label={en("More actions")} aria-busy={refreshing || action.busy || undefined}>
            {refreshing || action.busy ? <LoaderCircle className="animate-spin" /> : <Ellipsis />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {settings && (
            <>
              <DropdownMenuItem
                disabled={disabled}
                onSelect={() => {
                  action.reset();
                  edit(true);
                }}
              >
                <Pencil />
                {en("Edit merge request")}
              </DropdownMenuItem>
              {settings.state === "opened" && (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={() => action.submit({
                    kind: "edit",
                    expectedSha: task.headSha!,
                    mergeEdit: { updated: settings.updated, draft: !settings.draft },
                  })}
                >
                  {settings.draft ? <CircleCheck /> : <CircleDashed />}
                  {settings.draft ? en("Mark as ready") : en("Mark as draft")}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
            </>
          )}
          {onRefresh && (
            <DropdownMenuItem disabled={refreshing} onSelect={onRefresh}>
              <RefreshCw />
              {en("Refresh")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void copyText(task.url).then(() => toast.success(en("Link copied")), reportError)}>
            <Link2 />
            {en("Copy link")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void browse(task.url).catch(reportError)}>
            <ExternalLink />
            {en("Open in {{provider}}", { provider: request.provider })}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {action.error && <p className="gl-edit-error" role="alert">{action.error}</p>}
      {editing && settings && <EditDialog request={request} task={task} settings={settings} close={() => edit(false)} />}
    </>
  );
}
