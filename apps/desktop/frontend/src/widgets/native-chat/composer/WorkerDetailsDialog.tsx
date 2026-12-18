import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import type { Worker } from "../../../shared/api/orchestration";
import { copyText } from "../../../shared/lib/clipboard";
import { Button } from "../../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../../shared/ui/dialog";

export function WorkerDetailsDialog({
  worker,
  status,
  action,
  tokens,
  close,
  open,
}: {
  worker: Worker;
  status: string;
  action?: string;
  tokens?: string;
  close: () => void;
  open: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const rows = [
    ["Status", status],
    ["Workflow stage", worker.stage],
    ["Last action", action],
    [
      "Agent",
      worker.role
        ? worker.agent
        : [worker.agent, worker.model].filter(Boolean).join(" · "),
    ],
    [
      "Role",
      worker.role &&
        msg(worker.role === "research" ? "Researcher" : worker.role === "review" ? "Reviewer" : "Implementation"),
    ],
    [
      "Assigned model",
      worker.role &&
        [worker.requestedModel || worker.model, worker.effort]
          .filter(Boolean)
          .join(" · "),
    ],
    [
      "Sent at launch",
      worker.role && (worker.passedModel || msg("Not started")),
    ],
    [
      "Confirmed by provider",
      worker.role && (worker.confirmedModel || msg("Not reported")),
    ],
    ["Workspace", worker.role && (worker.branch || worker.workspaceName)],
    [
      "Review verdict",
      worker.verdict &&
        msg(worker.verdict === "approved" ? "Approved" : "Changes requested"),
    ],
    ["Tokens", tokens],
    ["Task ID", worker.taskId],
    ["Dispatch ID", worker.id],
  ] as const;
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent size="form">
        <DialogTitle>{worker.title}</DialogTitle>
        <DialogDescription>{msg("Worker details")}</DialogDescription>
        <div className="max-h-[58vh] space-y-3 overflow-y-auto">
          {worker.spec && (
            <section>
              <h3 className="text-xs font-medium text-muted-foreground">
                {msg("Task")}
              </h3>
              <p className="max-h-36 overflow-auto whitespace-pre-wrap break-words select-text text-sm">
                {worker.spec}
              </p>
            </section>
          )}
          <dl
            className={
              worker.role
                ? "divide-y divide-border text-ui *:py-1.5"
                : "space-y-2 text-sm"
            }
          >
            {rows
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="shrink-0 text-muted-foreground">
                    {msg(label)}
                  </dt>
                  <dd className="min-w-0 select-text break-all text-right">
                    {value}
                  </dd>
                </div>
              ))}
          </dl>
          {worker.role &&
            worker.confirmedModel &&
            worker.confirmedModel !== worker.model && (
              <p role="alert" className="text-xs text-destructive">
                {msg("The provider reported a different model.")}
              </p>
            )}
          {worker.role && (worker.result || worker.reason) && (
            <section>
              <h3 className="text-xs font-medium text-muted-foreground">
                {msg("Worker report")}
              </h3>
              <p className="max-h-44 overflow-auto whitespace-pre-wrap break-words select-text text-sm">
                {worker.result || worker.reason}
              </p>
            </section>
          )}
        </div>
        {!!worker.pendingApprovals?.length && (
          <p className="text-xs text-status-warning-text">
            {msg("Open the worker chat to review its pending requests.")}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void copyText(worker.id)
                .then(() => setCopied(true))
                .catch((e: Error) => setError(e.message))
            }
          >
            {copied ? <Check /> : <Copy />}{" "}
            {copied ? msg("Copied") : msg("Copy dispatch ID")}
          </Button>
          <Button size="sm" disabled={!worker.threadId} onClick={open}>
            <ArrowUpRight />
            {msg(" Open worker chat")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
