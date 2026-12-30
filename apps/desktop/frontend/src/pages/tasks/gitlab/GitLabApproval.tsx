import { useState } from "react";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, MessageSquare, Undo2, UserRoundCheck } from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg, t } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Textarea } from "../../../shared/ui/input";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { browse, type Task } from "../data";
import { formatHostedError } from "../hosted-error";
import type { Detail, ReviewRequest } from "../ReviewInbox";
import { refreshReview } from "../review/review-actions";
import { reviewWords } from "./words";
import { GitLabPeople } from "./GitLabBits";

type Change = { action: "approve" | "unapprove"; expectedSha: string; text?: string };

export function GitLabApproval({
  review,
  request,
  task,
  open,
  onThreads,
}: {
  onThreads: () => void;
  review: Detail;
  request: ReviewRequest;
  task: Task;
  open: number;
}) {
  const state = review.approval;
  const [change, setChange] = useState<Change>();
  const client = useQueryClient();
  const key = ["review-inbox", "approval", request];
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const post = useMutation({
    mutationKey: key,
    networkMode: "always",
    retry: false,
    mutationFn: (command: Change) => api("hosted/inbox/approval", { ...request, ...command }),
    onSettled: async () => {
      await refreshReview(client, request);
    },
  });
  const revoke = change?.action === "unapprove";
  const stale =
    !state?.allowed || state.reauthenticate || change?.expectedSha !== state.sha || state.approved !== revoke;
  return (
    <div className="gl-summary-row gl-approval">
      {review.item && !state ? (
        <span className="text-muted-foreground">{msg("Approval status unavailable")}</span>
      ) : (
        <>
          {review.approvals && !state?.remaining ? <CheckCircle2 className="text-status-success" /> : <UserRoundCheck />}
          <b>
            {state?.remaining
              ? msg("{{count}} more approvals needed", { count: state.remaining, defaultValue_one: "{{count}} more approval needed" })
              : review.approvals ? msg("Approved by") : msg("No approvals yet")}
          </b>
          {!!review.approvedBy?.length && (
            <span className="gl-approved-by">
              {!!state?.remaining && msg("Approved by")}
              <GitLabPeople item={task} users={review.approvedBy} />
            </span>
          )}
        </>
      )}
      <span className="flex-1" />
      {open > 0 && (
        <button type="button" className="gl-unresolved-summary" onClick={onThreads}>
          <MessageSquare />
          {msg("{{count}} unresolved threads", { count: open, defaultValue_one: "{{count}} unresolved thread" })}
        </button>
      )}
      {state?.allowed &&
        (state.reauthenticate ? (
          <Button size="xs" variant="outline" onClick={() => void browse(task.url)}>
            <ExternalLink />
            {msg("Approve in GitLab")}
          </Button>
        ) : (
          <Button
            size="xs"
            variant={state.approved ? "outline" : "default"}
            disabled={busy}
            onClick={() =>
              setChange({
                action: state.approved ? "unapprove" : "approve",
                expectedSha: state.sha,
              })
            }
          >
            {state.approved ? (
              <>
                <Undo2 />
                {msg("Revoke approval")}
              </>
            ) : (
              <>
                <CheckCircle2 />
                {msg("Approve")}
              </>
            )}
          </Button>
        ))}
      {post.error && (
        <p className="w-full text-xs text-destructive" role="alert">
          {formatHostedError(request.provider, post.error)}
        </p>
      )}
      {change && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) setChange(undefined);
          }}
        >
          <DialogContent size="confirm" initialFocus="cancel" aria-describedby={undefined}>
            <DialogTitle>{revoke ? msg("Revoke your approval?") : msg("Approve this revision?")}</DialogTitle>
            <DialogBody className="grid gap-2">
              <strong className="font-medium [overflow-wrap:anywhere]">
                {task.repo} {task.id} · {task.title}
              </strong>
              <code className="break-all">
                {task.branch} → {task.targetBranch} · {change.expectedSha.slice(0, 12)}
              </code>
              {!revoke && request.provider === "GitHub" && (
                <Textarea
                  rows={3}
                  value={change.text ?? ""}
                  placeholder={msg("Review summary (optional)")}
                  aria-label={msg("Review summary")}
                  onChange={(event) => setChange({ ...change, text: event.target.value })}
                />
              )}
              {!revoke && open > 0 && (
                <p>
                  {msg("Unresolved threads")} · {open}
                </p>
              )}
              {stale && (
                <p className="text-destructive" role="alert">
                  {reviewWords(request.provider).changed}
                </p>
              )}
            </DialogBody>
            <DialogFooter>
              <Button data-dialog-cancel variant="outline" onClick={() => setChange(undefined)}>
                {msg("Cancel")}
              </Button>
              <Button
                disabled={busy || stale}
                onClick={() => {
                  if (stale || client.isMutating({ mutationKey: key })) return;
                  post.mutate(change);
                  setChange(undefined);
                }}
              >
                {revoke ? msg("Revoke approval") : msg("Approve")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
