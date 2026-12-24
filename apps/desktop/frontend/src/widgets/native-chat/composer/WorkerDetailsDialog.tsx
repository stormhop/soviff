import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import type { Worker } from "../../../shared/api/orchestration";
import { effortLabel } from "../../../entities/harness/model/types";
import { shortTaskTitle } from "./model/task-title";
import { WorkerReport, WorkerText } from "./WorkerReport";
import { copyText } from "../../../shared/lib/clipboard";
import { Button } from "../../../shared/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../../shared/ui/dialog";

export function WorkerDetailsDialog({
  worker,
  agent,
  status,
  action,
  tokens,
  close,
  open,
}: {
  worker: Worker;
  agent: string;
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
    ["Workflow stage", worker.stage !== worker.role && worker.stage],
    ["Last action", action],
    [
      "Agent",
      worker.role
        ? agent
        : [agent, worker.model].filter(Boolean).join(" · "),
    ],
    [
      "Role",
      worker.role &&
        msg(worker.role === "research" ? "Researcher" : worker.role === "review" ? "Reviewer" : "Implementation"),
    ],
    [
      "Assigned model",
      worker.role &&
        [worker.requestedModel || worker.model, worker.effort && effortLabel(worker.effort)]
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
      <DialogContent size="form" scrollable="body" showCloseButton>
        <DialogTitle className="pr-8">{shortTaskTitle(worker.title)}</DialogTitle>
        <DialogDescription>{msg("Worker details")}</DialogDescription>
        <DialogBody className="space-y-3">
          {worker.role && (worker.result || worker.reason) && (
            <section>
              <h3 className="text-xs font-medium text-muted-foreground">
                {msg("Worker report")}
              </h3>
              <WorkerReport worker={worker} className="text-sm" />
            </section>
          )}
          {worker.spec && (
            <section>
              <h3 className="text-xs font-medium text-muted-foreground">
                {msg("Task")}
              </h3>
              {worker.role === "review" && (
                <p className="text-sm">
                  {msg("Check the result against the task and report any defects. The reviewer does not edit files.")}
                </p>
              )}
              <details open={worker.role !== "review" && !worker.result && !worker.reason}>
                <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                  {msg("Full instructions for the agent")}
                </summary>
                <WorkerText worker={worker} text={worker.spec} className="mt-2 text-sm" />
              </details>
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
        </DialogBody>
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
