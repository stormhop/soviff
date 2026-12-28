import { useState } from "react";
import { CheckCircle2, CircleAlert, GitMerge, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { msg as en } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Field } from "../../../shared/ui/field";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Input, Textarea } from "../../../shared/ui/input";
import { SelectField } from "../../../shared/ui/select";
import type { Task } from "../data";
import type { ReviewRequest } from "../ReviewInbox";
import type { Pipeline } from "../gitlab/pipelines";
import type { MergeSettings } from "../gitlab/MergeSettings";
import { reviewWords } from "../gitlab/words";
import { mergeMethodLabel, pullStatus, useReviewCommand, type PullInfo } from "./review-actions";

type Props = { request: ReviewRequest; task: Task };

function Revision({ task, sha }: { task: Task; sha: string }) {
  return (
    <div className="grid gap-1">
      <strong className="[overflow-wrap:anywhere]">
        {task.repo} {task.id} · {task.title}
      </strong>
      <code className="break-all">
        {task.branch} → {task.targetBranch} · {sha.slice(0, 12)}
      </code>
    </div>
  );
}

export function MergeAction({ request, task, pull, ready, settings }: Props & {
  pull?: PullInfo;
  ready: boolean;
  settings?: MergeSettings;
}) {
  const lab = request.provider === "GitLab";
  const methods = lab ? ["merge", "squash"] : (pull?.mergeMethods ?? []);
  const [picked, pick] = useState<{ method: string; squash?: boolean }>();
  const preferred = settings?.squash ? "squash" : pull?.defaultMethod;
  const method = picked && picked.squash === settings?.squash && methods.includes(picked.method)
    ? picked.method
    : preferred && methods.includes(preferred) ? preferred : methods[0];
  const [confirm, setConfirm] = useState<{ sha: string; branch: string; method: string; updated?: string }>();
  const [removeSource, setRemoveSource] = useState(false);
  const [squashMessage, setSquashMessage] = useState("");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const action = useReviewCommand(request);
  const sha = task.headSha || "";
  const branch = task.targetBranch || "";
  const allowed = !!sha && !!branch && ready && !!method && /^(open|opened)$/i.test(task.state);
  const stale = !allowed || confirm?.sha !== sha || confirm?.branch !== branch || confirm?.method !== method ||
    confirm?.updated !== settings?.updated;
  if (!["open", "opened", "draft"].includes(task.state.toLowerCase()) && !confirm) return null;
  return (
    <div className="review-merge-action">
      {pull && (
        <strong className="flex items-center gap-2">
          {allowed ? (
            <CheckCircle2 className="text-status-success" />
          ) : (
            <CircleAlert className="text-muted-foreground" />
          )}
          {pull.canMerge && !ready ? en("Waiting for checks") : pullStatus(pull)}
        </strong>
      )}
      {!!methods.length && (
        <div className="review-merge-controls">
          <Button
            size="toolbar"
            className="review-merge-button"
            disabled={!allowed || action.busy}
            onClick={() => {
              action.reset();
              setTitle("");
              setMessage("");
              setSquashMessage("");
              setRemoveSource(!!settings?.removeSourceBranch);
              setConfirm({ sha, branch, method, updated: settings?.updated });
            }}
          >
            <GitMerge />
            {mergeMethodLabel(method, lab)}
          </Button>
          {methods.length > 1 && (
            <SelectField
              size="xs"
              value={method}
              onValueChange={(method) => pick({ method, squash: settings?.squash })}
              aria-label={en("Merge method")}
              options={methods.map((value) => ({ value, label: mergeMethodLabel(value, lab) }))}
            />
          )}
        </div>
      )}
      {action.error && !confirm && (
        <p role="alert" className="text-destructive">
          {action.error}
        </p>
      )}
      {confirm && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !action.busy) setConfirm(undefined);
          }}
        >
          <DialogContent size="confirm" initialFocus="cancel" aria-describedby={undefined}>
            <DialogTitle>{mergeMethodLabel(confirm.method, lab)}</DialogTitle>
            <DialogBody className="grid gap-3">
              <Revision task={task} sha={confirm.sha} />
              {lab && settings && (
                <>
                  {confirm.method === "squash" && (
                    <Field label={en("Squash commit message")}>
                      <Textarea rows={2} value={squashMessage} onChange={(e) => setSquashMessage(e.target.value)}
                        placeholder={en("Use the GitLab default")} disabled={action.busy} />
                    </Field>
                  )}
                  <Field label={en("Merge commit message")}>
                    <Textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)}
                      placeholder={en("Use the GitLab default")} disabled={action.busy} />
                  </Field>
                  <label className="flex items-center gap-2 text-ui">
                    <Checkbox checked={removeSource} disabled={settings.forceRemove || action.busy}
                      onCheckedChange={(checked) => setRemoveSource(checked === true)} />
                    {en("Delete source branch when merged")}
                  </label>
                </>
              )}
              {!lab && ["merge", "squash"].includes(confirm.method) && (
                <>
                  <Input
                    value={title}
                    aria-label={en("Commit title")}
                    placeholder={en("Commit title (optional)")}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                  <Textarea
                    value={message}
                    aria-label={en("Commit message")}
                    placeholder={en("Commit message (optional)")}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </>
              )}
              {stale && (
                <p role="alert" className="text-destructive">
                  {reviewWords(request.provider).changed}
                </p>
              )}
              {action.error && (
                <p role="alert" className="text-destructive">
                  {action.error}
                </p>
              )}
            </DialogBody>
            <DialogFooter>
              <Button
                data-dialog-cancel
                variant="outline"
                disabled={action.busy}
                onClick={() => setConfirm(undefined)}
              >
                {en("Cancel")}
              </Button>
              <Button
                disabled={action.busy || stale}
                onClick={() =>
                  action.submit(
                    {
                      kind: "merge",
                      action: confirm.method,
                      expectedSha: confirm.sha,
                      targetBranch: confirm.branch,
                      ...(lab && settings ? {
                        mergeOptions: {
                          updated: settings.updated,
                          removeSourceBranch: removeSource,
                          mergeCommitMessage: message,
                          squashCommitMessage: confirm.method === "squash" ? squashMessage : undefined,
                        },
                      } : { title, text: message }),
                    },
                    () => {
                      setConfirm(undefined);
                      toast.success(
                        confirm.method === "queue" ? en("Added to merge queue") : en("Merge accepted"),
                      );
                    },
                  )
                }
              >
                {en("Confirm merge")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function WorkflowApproval({ task, request, runs, repo }: Props & { runs: Pipeline[]; repo?: string }) {
  const action = useReviewCommand(request);
  const waiting = runs.filter((run) => run.needsApproval && run.sha === task.headSha);
  const ids = waiting.filter((run) => run.canApprove).map((run) => run.id);
  const [selected, select] = useState<{ ids: number[]; sha: string; branch: string }>();
  const stale =
    !selected ||
    selected.sha !== task.headSha ||
    selected.branch !== task.targetBranch ||
    !selected.ids.every((id) => ids.includes(id));
  if (!waiting.length && !selected) return null;
  return (
    <div className="workflow-approval">
      <ShieldAlert className="text-status-warning-foreground" />
      <div className="min-w-0 flex-1">
        <strong>
          {en("Workflows awaiting approval")} · {waiting.length}
        </strong>
        <p>{waiting.map((run) => run.name || "#" + run.id).join(", ")}</p>
      </div>
      {!!ids.length && task.headSha && task.targetBranch && (
        <Button
          size="toolbar"
          variant="outline"
          disabled={action.busy}
          onClick={() => {
            action.reset();
            select({ ids, sha: task.headSha!, branch: task.targetBranch! });
          }}
        >
          {en("Approve workflows to run")}
        </Button>
      )}
      {selected && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !action.busy) select(undefined);
          }}
        >
          <DialogContent size="confirm" initialFocus="cancel" aria-describedby={undefined}>
            <DialogTitle>{en("Approve workflows to run")}</DialogTitle>
            <DialogBody className="grid gap-3">
              <Revision task={task} sha={selected.sha} />
              <p>
                {en("Review the code from {{repo}} before allowing it to run in GitHub Actions.", {
                  repo: repo || task.author || task.branch,
                })}
              </p>
              <ul>
                {selected.ids.map((id) => (
                  <li key={id}>
                    #{id} · {waiting.find((run) => run.id === id)?.name}
                  </li>
                ))}
              </ul>
              {stale && <p role="alert">{reviewWords(request.provider).changed}</p>}
              {action.error && (
                <p role="alert" className="text-destructive">
                  {action.error}
                </p>
              )}
            </DialogBody>
            <DialogFooter>
              <Button data-dialog-cancel variant="outline" disabled={action.busy} onClick={() => select(undefined)}>
                {en("Cancel")}
              </Button>
              <Button
                disabled={action.busy || stale}
                onClick={() =>
                  action.submit(
                    {
                      kind: "approve",
                      ids: selected.ids,
                      expectedSha: selected.sha,
                      targetBranch: selected.branch,
                    },
                    () => {
                      select(undefined);
                      toast.success(en("Workflows approved"));
                    },
                  )
                }
              >
                {en("Approve and run")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function PullActions({ request, task, pull }: Props & { pull: PullInfo }) {
  const action = useReviewCommand(request);
  const [confirm, ask] = useState<{ action: "draft" | "ready" | "close" | "reopen" | "changes"; sha: string }>();
  const [text, write] = useState("");
  const open = task.state === "open" || task.state === "Draft";
  const labels = {
    draft: en("Convert to draft"),
    ready: en("Ready for review"),
    close: en("Close pull request"),
    reopen: en("Reopen pull request"),
    changes: en("Request changes"),
  };
  const enabled = {
    draft: pull.canUpdate && task.state === "open",
    ready: pull.canUpdate && task.state === "Draft",
    close: open && pull.canClose,
    reopen: task.state === "closed" && pull.canReopen,
    changes: !pull.isAuthor && task.state === "open",
  };
  return (
    <div className="pull-actions">
      {(Object.keys(labels) as (keyof typeof labels)[])
        .filter((key) => enabled[key])
        .map((key) => (
          <Button
            key={key}
            variant="outline"
            size="xs"
            disabled={action.busy || !task.headSha}
            onClick={() => {
              action.reset();
              ask({ action: key, sha: task.headSha! });
            }}
          >
            {labels[key]}
          </Button>
        ))}
      {confirm && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !action.busy) ask(undefined);
          }}
        >
          <DialogContent size="confirm" initialFocus="cancel" aria-describedby={undefined}>
            <DialogTitle>{labels[confirm.action]}</DialogTitle>
            <DialogBody className="grid gap-3">
              <Revision task={task} sha={confirm.sha} />
              {confirm.action === "changes" && (
                <Textarea
                  aria-label={en("Review summary")}
                  value={text}
                  placeholder={en("Explain what needs to change")}
                  onChange={(e) => write(e.target.value)}
                />
              )}
              {action.error && (
                <p role="alert" className="text-destructive">
                  {action.error}
                </p>
              )}
              {confirm.sha !== task.headSha && <p role="alert">{reviewWords(request.provider).changed}</p>}
            </DialogBody>
            <DialogFooter>
              <Button data-dialog-cancel variant="outline" disabled={action.busy} onClick={() => ask(undefined)}>
                {en("Cancel")}
              </Button>
              <Button
                disabled={
                  action.busy ||
                  confirm.sha !== task.headSha ||
                  !enabled[confirm.action] ||
                  (confirm.action === "changes" && !text.trim())
                }
                onClick={() =>
                  action.submit(
                    {
                      kind: "pull",
                      action: confirm.action,
                      expectedSha: confirm.sha,
                      text: confirm.action === "changes" ? text : "",
                    },
                    () => {
                      ask(undefined);
                      write("");
                    },
                  )
                }
              >
                {labels[confirm.action]}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
