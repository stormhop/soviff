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
    ["Agent", [worker.agent, worker.model].filter(Boolean).join(" · ")],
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
        <dl className="space-y-2 text-sm">
          {rows
            .filter(([, value]) => value)
            .map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{msg(label)}</dt>
                <dd className="break-all text-right">{value}</dd>
              </div>
            ))}
        </dl>
        {!!worker.pendingApprovals?.length && (
          <p className="text-xs text-status-warning-text">{msg("Open the worker chat to review its pending requests.")}</p>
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
            <ArrowUpRight />{msg(" Open worker chat")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
