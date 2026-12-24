import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../../shared/ui/dialog";
import { formatDurationMs } from "../transcript/lib/activity-summary";
import { MarkdownContent } from "../transcript/MarkdownContent";
import { shortTaskTitle } from "./model/task-title";
import { shortTokens } from "./model/context-usage";

type Step = {
  id: string;
  role: "coordinator" | "implementation" | "research" | "review";
  title: string;
  durationMs: number;
  queueMs: number;
  input: number;
  output: number;
  cached: number;
  continued?: boolean;
  retired?: boolean;
};
type Stats = {
  elapsedMs: number;
  firstWorkerMs: number;
  busyMs: number;
  queueMs: number;
  peak: number;
  average: number;
  checks?: string;
  steps: Step[];
};
const duration = (ms: number) =>
  formatDurationMs(ms) || msg("{{value}}s", { value: 0 });
const roles = {
  coordinator: "Coordinator",
  implementation: "Implementation",
  research: "Researcher",
  review: "Reviewer",
};

export function TeamStatsDialog({
  threadId,
  run,
  live,
  close,
}: {
  threadId: string;
  run: string;
  live: boolean;
  close: () => void;
}) {
  const { data, error } = useQuery({
    queryKey: ["orchestration", "dock", "stats", threadId, run],
    queryFn: () => api<Stats>("orchestration/team-stats", { threadId }),
    refetchInterval: live ? 2000 : false,
  });
  const sum = (field: "input" | "output" | "cached") =>
    shortTokens(
      data?.steps.reduce((total, step) => total + step[field], 0) ?? 0,
    );
  if (!data && !error) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent size="form" scrollable="body" showCloseButton>
        <DialogTitle className="pr-8">{msg("Run statistics")}</DialogTitle>
        <DialogDescription>
          {msg(
            "Queue time adds up across tasks. Concurrency counts active workers. Tokens include completed turns only.",
          )}
        </DialogDescription>
        {error && <p role="alert">{msg("Could not load team activity.")}</p>}
        {data && (
          <DialogBody className="space-y-3 text-ui tabular-nums">
            <dl className="grid grid-cols-2 gap-3">
              {[
                [msg("Elapsed time"), duration(data.elapsedMs)],
                [msg("Before first worker"), duration(data.firstWorkerMs)],
                [msg("Time with active workers"), duration(data.busyMs)],
                [msg("Combined queue time"), duration(data.queueMs)],
                [msg("Uncached input"), shortTokens(data.steps.reduce((n, step) => n + Math.max(0, step.input - step.cached), 0))],
                [msg("Tasks continued in an existing chat"), String(data.steps.filter(step => step.continued).length)],
                [
                  msg("Average / peak concurrency"),
                  data.average.toFixed(1) + " / " + data.peak,
                ],
                [
                  msg("Tokens in / out / cached"),
                  [sum("input"), sum("output"), sum("cached")].join(" / "),
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            {data.checks && (
              <div>
                <strong>{msg("Verification plan")}</strong>
                <MarkdownContent text={data.checks} />
              </div>
            )}
            {data.steps.map((step) => (
              <div
                key={step.id || step.role}
                className="border-t border-border pt-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words">
                    {shortTaskTitle(step.title) || msg(roles[step.role])}
                  </span>
                  <span className="shrink-0">{duration(step.durationMs)}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {[
                    step.title && msg(roles[step.role]),
                    step.retired && msg("Replaced"),
                    step.continued && msg("Same chat"),
                    step.queueMs > 0 &&
                      msg("Queued for {{duration}}", {
                        duration: duration(step.queueMs),
                      }),
                    msg("{{value}} tokens", {
                      value: shortTokens(step.input + step.output),
                    }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
            ))}
          </DialogBody>
        )}
      </DialogContent>
    </Dialog>
  );
}
