import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  GitBranch,
  Info,
  Loader2,
  MoreHorizontal,
  Settings2,
  ShieldCheck,
  Square,
  UsersRound,
} from "lucide-react";
import { useStatusQuery } from "../../../shared/api/query-client";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import type { Team } from "../../../entities/session/model/generated";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { api } from "../../../shared/api/client";
import type {
  Worker,
  WorkerAction,
  QueuedTask,
} from "../../../shared/api/orchestration";
import { msg } from "../../../shared/i18n/use-translate";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../../shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../../shared/ui/dropdown-menu";
import { openSidebarTab } from "../../right-sidebar/tabs";

type Props = {
  team: Team;
  threadId: string;
  threadStatus?: string;
  workers: Worker[];
  queue: QueuedTask[];
  ready: boolean;
  readError: unknown;
  open: (w: Worker) => void;
  details: (w: Worker) => void;
  busy: boolean;
  stop: (id: string) => Promise<void>;
  action: (w: Worker, cmd: "keep-open" | "release") => Promise<void>;
  describe: (w: Worker) => string;
  formatAction: (action?: WorkerAction) => string;
};

const active = (w: Worker) =>
  ["starting", "running", "stopping"].includes(w.status);
const failed = (w: Worker) =>
  ["failed", "lost", "abandoned", "stopped"].includes(w.status);
const mismatch = (w: Worker) =>
  !!w.confirmedModel && w.model !== w.confirmedModel;
function workerLabel(w: Worker, { describe, formatAction }: Props) {
  if (mismatch(w)) return msg("Model mismatch");
  if (w.stopped && !active(w)) return msg("Stopped");
  if (w.verdict)
    return msg(w.verdict === "approved" ? "Approved" : "Changes requested");
  if (w.pendingApprovals?.length || w.threadStatus === "waiting_approval")
    return msg("Waiting on you");
  if (w.status === "running" && w.threadStatus === "completed")
    return msg("Waiting for a worker report");
  if (w.status === "running" && w.role === "review" && !w.currentAction?.active)
    return msg("Review in progress");
  if (w.status === "succeeded" && w.role === "implementation")
    return msg("Report received");
  return w.status === "running" && w.currentAction?.active
    ? formatAction(w.currentAction)
    : describe(w);
}
function BranchChanges({
  worker,
  close,
}: {
  worker: Worker;
  close: () => void;
}) {
  const workspace = useWorkspacesStore((s) => s.byId[worker.workspaceId]);
  const { data, error, isFetching } = useStatusQuery(
    { repo: workspace?.path ?? "", mode: "working", base: "" },
    !!workspace && !workspace.pathUnavailable,
  );
  const [show, setShow] = useState(false);
  const files = data?.files ?? [];
  function open(path?: string) {
    close();
    void openSidebarTab(
      worker.workspaceId,
      "diff",
      "diff:working",
      path || "Working changes",
      true,
      false,
      path ? { diffPath: path } : undefined,
    );
  }
  return (
    <div>
      <div className="team-worker-row">
        <button
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={show}
          onClick={() => setShow(!show)}
        >
          {show ? (
            <ChevronUp className="size-3.5" />
          ) : (
            <ChevronDown className="size-3.5" />
          )}
          <GitBranch className="size-4" />
          <span className="truncate font-mono">
            {worker.branch || worker.workspaceName}
          </span>
          <span className="ml-auto truncate text-xs text-muted-foreground">
            {worker.title}
          </span>
          {data && (
            <span className="text-xs text-status-success-text">
              +{files.reduce((sum, file) => sum + (file.added || 0), 0)}
            </span>
          )}
          {data && (
            <span className="text-xs text-destructive">
              −{files.reduce((sum, file) => sum + (file.deleted || 0), 0)}
            </span>
          )}
        </button>
        <Button
          size="xs"
          variant="outline"
          onClick={() => open()}
          disabled={!workspace || !!workspace.pathUnavailable}
        >
          {msg("Open")}
        </Button>
      </div>
      {show && (
        <div className="pl-5 text-xs">
          {files.map((file) => (
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-md p-1.5 hover:bg-accent"
              key={file.path}
              onClick={() => open(file.path)}
            >
              <span className="truncate font-mono">{file.path}</span>
              <span className="ml-auto text-status-success-text">
                +{file.added ?? 0}
              </span>
              <span className="text-destructive">−{file.deleted ?? 0}</span>
            </button>
          ))}
          {!files.length && (
            <p className="py-2 text-muted-foreground">
              {error || !workspace || workspace.pathUnavailable
                ? msg("Workspace is unavailable")
                : isFetching
                  ? msg("Loading…")
                  : msg("No changes")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function latestTeamWork(workers: Worker[]) {
  const latest = new Map<string, string>();
  for (const worker of workers)
    latest.set(worker.taskId || worker.id, worker.id);
  const ids = new Set(latest.values());
  return workers.filter(
    (w) =>
      ids.has(w.id) && !w.superseded && (!w.reviewOf || ids.has(w.reviewOf)),
  );
}

export function shortTaskTitle(title?: string) {
  return (title || "").replace(/^\s*#\s*Task:\s*/i, "").trim();
}

export function TeamWorkers(props: Props) {
  const {
    workers,
    queue,
    team,
    threadId,
    threadStatus,
    open,
    details,
    action,
    stop,
    ready,
    readError,
  } = props;
  const [override, setOverride] = useState<{
    run?: string;
    expanded: boolean;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [branches, showBranches] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const client = useQueryClient();
  const current = latestTeamWork(workers);
  const running = current.filter(active);
  const waiting = current.find(
    (w) => w.pendingApprovals?.length || w.threadStatus === "waiting_approval",
  );
  const issue = current.find(
    (w) => mismatch(w) || failed(w) || w.verdict === "changes_requested",
  );
  const completed = current.filter(
    (w) => w.role === "implementation" && w.status === "succeeded",
  );
  const implementations = current.filter((w) => w.role === "implementation");
  const reviews = current.filter((w) => w.role === "review");
  const queuedImplementations = queue.filter(
    (task) => task.role === "implementation",
  );
  const implementationTotal =
    implementations.length + queuedImplementations.length;
  const passedReviews = reviews.filter(
    (w) => w.status === "succeeded" && w.verdict === "approved",
  ).length;
  const approved =
    !!team.review &&
    completed.length === implementationTotal &&
    implementationTotal > 0 &&
    !queue.some((task) => task.role === "review") &&
    completed.every((w) =>
      current.some(
        (r) =>
          r.reviewOf === w.id &&
          r.verdict === "approved" &&
          r.status === "succeeded",
      ),
    );
  const run = workers.at(-1)?.runId;
  const working = !!(running.length || queue.length);
  const expanded =
    override && override.run === run ? override.expanded : working || !!issue;
  const locked = busy || props.busy;
  const spaces = [
    ...new Map(
      workers
        .filter(
          (w) => w.workspaceId && w.threadId && w.role === "implementation",
        )
        .map((w) => [w.workspaceId, w]),
    ).values(),
  ];
  async function perform(
    kind: "stop" | "fix" | "retry" | "retry-review",
    w?: Worker,
  ) {
    if (locked) return;
    if (
      kind === "stop" &&
      !(await confirmAction({
        title: msg("Stop team?"),
        description: msg(
          "Cancel queued tasks and stop active workers in this run. Existing changes will be kept.",
        ),
        confirmLabel: msg("Stop team"),
        destructive: true,
      }))
    )
      return;
    if (
      w?.status === "lost" &&
      !(await confirmAction({
        title: msg("Start another attempt?"),
        description: msg(
          "Check the previous chat and workspace first. The original process may still be running.",
        ),
        confirmLabel: msg("Retry"),
      }))
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api(
        kind === "stop"
          ? "orchestration/team-stop"
          : "orchestration/team-action",
        { threadId, id: w?.id, action: kind },
      );
      setOverride(undefined);
      await client.invalidateQueries({ queryKey: ["orchestration"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (readError)
    return (
      <p className="text-xs text-destructive" role="alert">
        {msg("Could not load team activity.")}
      </p>
    );
  if (!ready) return null;
  if (!workers.length && !queue.length) {
    if (threadStatus !== "completed") return null;
    return (
      <p className="mx-auto w-full max-w-(--chat-content-max-width) text-xs text-muted-foreground">
        {msg("No worker was started")}
      </p>
    );
  }
  const stopped = current.some((w) => w.stopped);
  const summary =
    stopped && !working
      ? msg("This team was stopped")
      : waiting
        ? msg("Waiting on you")
        : issue
          ? workerLabel(issue, props)
          : working
            ? [
                running.length
                  ? msg("{{count}} workers running", {
                      count: running.length,
                      defaultValue_one: "{{count}} worker running",
                    })
                  : "",
                queue.length
                  ? msg("{{count}} queued", { count: queue.length })
                  : "",
              ]
                .filter(Boolean)
                .join(" · ")
            : approved
              ? msg("Review passed")
              : team.review
                ? msg("Awaiting review")
                : msg("Report received");
  return (
    <div
      data-team-workers=""
      className="team-workers mx-auto w-full max-w-(--chat-content-max-width) text-xs"
    >
      <div className="team-worker-box">
        <div className="flex min-h-9 items-center gap-1">
          <button
            type="button"
            className="flex min-w-0 items-center gap-2 text-left"
            aria-expanded={expanded}
            onClick={() => setOverride({ run, expanded: !expanded })}
          >
            <UsersRound className="size-4 shrink-0" />
            <span className="font-medium">{msg("Workers")}</span>
            <span
              className={
                issue || waiting
                  ? "truncate text-status-warning-text"
                  : approved
                    ? "truncate text-status-success-text"
                    : "truncate text-muted-foreground"
              }
            >
              {issue || waiting
                ? summary
                : completed.length && implementationTotal
                  ? msg("{{done}}/{{total}} reports", {
                      done: completed.length,
                      total: implementationTotal,
                    })
                  : summary}
            </span>
            {expanded ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronUp className="size-3.5" />
            )}
          </button>
          <div className="flex-1" />
          {team.review && implementationTotal > 0 && (
            <Button
              size="xs"
              variant={approved ? "ghost-muted" : "outline"}
              aria-label={msg("Review results")}
              onClick={() => setReviewOpen(true)}
            >
              <ShieldCheck className="size-3.5" />
              {approved
                ? msg("Review passed {{done}}/{{total}}", {
                    done: passedReviews,
                    total: implementationTotal,
                  })
                : msg("Review progress {{done}}/{{total}}", {
                    done: passedReviews,
                    total: implementationTotal,
                  })}
            </Button>
          )}
          {working && (
            <Button
              size="xs"
              variant="ghost-muted"
              aria-label={msg("Stop team")}
              disabled={locked}
              onClick={() => void perform("stop")}
            >
              <Square className="size-3" />
              <span className="team-worker-wide">{msg("Stop team")}</span>
            </Button>
          )}
          {team.separateWorktrees && spaces.length > 0 && (
            <Button
              size="xs"
              variant="ghost-muted"
              aria-label={msg("Changes by branch")}
              onClick={() => showBranches(true)}
            >
              <GitBranch className="size-3.5" />
              <span className="team-worker-wide">
                {msg("Changes by branch")}
              </span>
            </Button>
          )}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={msg("Orchestration settings")}
            onClick={() => openSettingsScreen("orchestration")}
          >
            <Settings2 />
          </Button>
        </div>
        {expanded && (
          <div className="team-worker-scroll">
            {current.map((w) => (
              <div
                key={w.id}
                className="team-worker-row"
                data-team-role={w.role}
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-accent-foreground"
                  onClick={() => (w.threadId ? open(w) : details(w))}
                >
                  <AgentIcon agent={w.agent} className="size-4 shrink-0" />
                  <span className="truncate font-medium">
                    {shortTaskTitle(w.title) ||
                      msg(w.role === "review" ? "Reviewer" : "Implementation")}
                  </span>
                  <code className="team-worker-wide shrink-0 truncate text-2xs text-muted-foreground">
                    {w.model || w.requestedModel}
                  </code>
                  <span className="ml-auto truncate text-muted-foreground">
                    {workerLabel(w, props)}
                  </span>
                  {w.role === "review" && (
                    <ShieldCheck className="size-3.5 shrink-0" />
                  )}
                  {failed(w) ||
                  mismatch(w) ||
                  w.verdict === "changes_requested" ||
                  w.pendingApprovals?.length ? (
                    <AlertCircle className="size-3.5 shrink-0 text-status-warning-text" />
                  ) : active(w) ? (
                    <Loader2 className="size-3.5 shrink-0 text-accent-foreground motion-safe:animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-3.5 shrink-0 text-status-success" />
                  )}
                </button>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={msg("Worker details")}
                  onClick={() => details(w)}
                >
                  <Info />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={msg("Actions for {{v0}}", { v0: w.title })}
                      disabled={locked}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => details(w)}>
                      {msg("Worker details…")}
                    </DropdownMenuItem>
                    {w.threadId && (
                      <DropdownMenuItem onSelect={() => open(w)}>
                        {msg("Open worker")}
                      </DropdownMenuItem>
                    )}
                    {w.threadId && !w.keepOpen && !w.releasedAt && (
                      <DropdownMenuItem
                        onSelect={() => void action(w, "keep-open")}
                      >
                        {msg("Keep open")}
                      </DropdownMenuItem>
                    )}
                    {w.threadId && !w.releasedAt && !active(w) && (
                      <DropdownMenuItem
                        onSelect={() => void action(w, "release")}
                      >
                        {msg("Close worker chat")}
                      </DropdownMenuItem>
                    )}
                    {active(w) && (
                      <DropdownMenuItem onSelect={() => void stop(w.id)}>
                        {msg("Stop worker")}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ))}
            {queue.map((q) => (
              <div key={q.id} className="team-worker-row text-muted-foreground">
                <Clock3 className="size-3.5 shrink-0" />
                <span className="truncate">{shortTaskTitle(q.title)}</span>
                <span className="ml-auto truncate">
                  {q.reason
                    ? msg(q.reason)
                    : msg(
                        q.status === "blocked"
                          ? "Waiting for a decision"
                          : q.status === "pending"
                            ? "Waiting for dependencies"
                            : "Waiting for a worker",
                      )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      {issue && !stopped && (
        <div className="team-worker-issue">
          <strong>
            {mismatch(issue)
              ? msg("The provider reported a different model.")
              : issue.verdict === "changes_requested"
                ? msg("Changes requested")
                : issue.role === "review"
                  ? msg("Review interrupted")
                  : workerLabel(issue, props)}
          </strong>
          {(issue.result || issue.reason) && (
            <p className="line-clamp-2 break-words">
              {issue.result || issue.reason}
            </p>
          )}
          {(issue.startFailures ?? 0) >= 3 && (
            <p>
              {msg(
                "After three failed starts, check the provider and start a new task.",
              )}
            </p>
          )}
          <div className="mt-1 flex flex-wrap justify-end gap-2">
            <Button size="xs" variant="outline" onClick={() => details(issue)}>
              {msg("Worker details")}
            </Button>
            {issue.verdict === "changes_requested" ? (
              <Button
                size="xs"
                disabled={locked}
                onClick={() => void perform("fix", issue)}
              >
                {msg("Send back for fixes")}
              </Button>
            ) : (
              !mismatch(issue) &&
              (issue.startFailures ?? 0) < 3 &&
              issue.status !== "abandoned" && (
                <Button
                  size="xs"
                  disabled={locked}
                  onClick={() =>
                    void perform(
                      issue.role === "review" ? "retry-review" : "retry",
                      issue,
                    )
                  }
                >
                  {msg(issue.role === "review" ? "Retry review" : "Retry")}
                </Button>
              )
            )}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {reviewOpen && (
        <Dialog open onOpenChange={setReviewOpen}>
          <DialogContent size="form">
            <DialogTitle>{msg("Review results")}</DialogTitle>
            <DialogDescription>
              {msg("{{done}} of {{total}} reviews passed", {
                done: passedReviews,
                total: implementationTotal,
              })}
            </DialogDescription>
            <div className="max-h-[55vh] space-y-2 overflow-auto">
              {implementations.map((implementation) => {
                const review = reviews.find(
                  (item) => item.reviewOf === implementation.id,
                );
                const passed =
                  review?.status === "succeeded" &&
                  review.verdict === "approved";
                return (
                  <section
                    key={implementation.id}
                    className="rounded-lg border border-border p-2.5"
                  >
                    <div className="flex items-center gap-2">
                      {passed ? (
                        <CheckCircle2 className="size-4 text-status-success" />
                      ) : (
                        <AlertCircle className="size-4 text-status-warning-text" />
                      )}
                      <strong className="min-w-0 flex-1 truncate">
                        {shortTaskTitle(implementation.title)}
                      </strong>
                      <span className="text-muted-foreground">
                        {review
                          ? workerLabel(review, props)
                          : msg("Waiting for review")}
                      </span>
                    </div>
                    {(review?.result || implementation.result) && (
                      <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground">
                        {review?.result || implementation.result}
                      </p>
                    )}
                    <div className="mt-2 flex justify-end gap-2">
                      {implementation.threadId && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => open(implementation)}
                        >
                          {msg("Open worker")}
                        </Button>
                      )}
                      {review?.threadId && (
                        <Button size="xs" onClick={() => open(review)}>
                          {msg("Open review")}
                        </Button>
                      )}
                      {review && (
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={msg("Worker details")}
                          onClick={() => details(review)}
                        >
                          <Info />
                        </Button>
                      )}
                    </div>
                  </section>
                );
              })}
              {queuedImplementations.map((task) => (
                <section
                  key={task.id}
                  className="rounded-lg border border-border p-2.5 text-muted-foreground"
                >
                  <div className="flex items-center gap-2">
                    <Clock3 className="size-4" />
                    <strong className="min-w-0 flex-1 truncate">
                      {shortTaskTitle(task.title)}
                    </strong>
                    <span>{msg("Queued")}</span>
                  </div>
                  <p className="mt-1">
                    {task.reason
                      ? msg(task.reason)
                      : msg("Waiting for a worker")}
                  </p>
                </section>
              ))}
            </div>
            <DialogFooter>
              <Button size="sm" onClick={() => setReviewOpen(false)}>
                {msg("Close")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {branches && (
        <Dialog open onOpenChange={showBranches}>
          <DialogContent size="form">
            <DialogTitle>{msg("Changes by branch")}</DialogTitle>
            <DialogDescription>
              {msg("Open the working changes in each worker workspace.")}
            </DialogDescription>
            <div className="max-h-80 overflow-auto">
              {spaces.map((w) => (
                <BranchChanges
                  key={w.workspaceId}
                  worker={w}
                  close={() => showBranches(false)}
                />
              ))}
            </div>
            <DialogFooter>
              <Button size="sm" onClick={() => showBranches(false)}>
                {msg("Close")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
