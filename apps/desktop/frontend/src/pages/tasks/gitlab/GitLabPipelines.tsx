import { useInfiniteQuery, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Clock3, GitBranch, List, MessageSquare, Play, RotateCw, Workflow, X } from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Hint } from "../../../shared/ui/Hint";
import { RefreshButton } from "../../../shared/ui/refresh-icon";
import { SelectField } from "../../../shared/ui/select";
import { Switch } from "../../../shared/ui/switch";
import { SkeletonRows, SkeletonCode } from "../../../shared/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "../../../shared/ui/toggle-group";
import { browse, type Task } from "../data";
import type { Detail } from "../ReviewInbox";
import { formatHostedError } from "../hosted-error";
import { formatRelativeDate } from "../jira/helpers";
import { syncVerifiedPipeline, type usePipelineHistory } from "./use-pipeline-history";
import { TaskCopyButton, TaskIconButton } from "../TaskMarkdown";
import { WorkflowApproval } from "../review/ReviewOperations";
import { JobTrace } from "./JobTrace";
import { PipelineStatus, runStatus } from "./GitLabBits";
import { reviewWords } from "./words";
import type { AgentMaterial } from "./ReviewAgent";
import {
  cleanTrace,
  jobStages,
  latestJobs,
  pipelineDuration,
  running,
  uniqueById,
  type Pipeline,
  type Job,
  type JobsPage,
  type LogTail,
  type PipelineRequest,
} from "./pipelines";
import "./pipelines.css";

type Operation = { kind: "create" | "retry"; sha: string; ref: string; id?: number };
const LIVE = 3_000;
const SLOW = 15_000;

type Ask = (context: AgentMaterial) => void;

function Failure({ provider, error, retry }: { provider: string; error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="gl-pipeline-failure">
      <span>{formatHostedError(provider, error)}</span>
      <Button size="xs" variant="outline" onClick={retry}>
        {msg("Retry")}
      </Button>
    </div>
  );
}

function JobLog({
  active,
  auto,
  positions,
  request,
  job,
  pipeline,
  ask,
  close,
}: {
  active: boolean;
  auto: boolean;
  positions: Map<number, number>;
  request: PipelineRequest;
  job: Job;
  pipeline: Pipeline;
  ask: Ask;
  close: () => void;
}) {
  const live = request.provider === "GitLab";
  const query = useQuery({
    queryKey: ["review-inbox", "job-trace", request, pipeline.id, job.id, pipeline.sha],
    queryFn: ({ signal }) =>
      api<LogTail>(
        "hosted/inbox/pipeline/log",
        {
          ...request,
          pipelineId: pipeline.id,
          expectedSha: pipeline.sha,
          jobId: job.id,
        },
        signal,
      ),
    enabled: active,
    gcTime: 0,
    staleTime: running(job.status) ? LIVE : Infinity,
    retry: false,
    refetchInterval: (q) => (active && auto && running(job.status) ? (q.state.error || !live ? SLOW : LIVE) : false),
  });
  const text = useMemo(() => cleanTrace(query.data?.text ?? ""), [query.data?.text]);
  const previous = useRef(job.status);
  useEffect(() => {
    if (!active) return;
    if (running(previous.current) && !running(job.status)) void query.refetch();
    previous.current = job.status;
  }, [active, job.status, query.refetch]);
  return (
    <section className="gl-job-log">
      <div className="gl-job-heading">
        <PipelineStatus status={job.status} allowFailure={job.allowFailure} compact />
        <b>{job.name}</b>
        {job.webUrl ? (
          <button
            type="button"
            className="text-xs text-primary hover:text-primary/80"
            aria-label={reviewWords(request.provider).openJob}
            onClick={() => void browse(job.webUrl)}
          >
            #{job.id}
          </button>
        ) : (
          <span>#{job.id}</span>
        )}
        {live && running(job.status) && !query.error && (
          <span className="gl-log-live" role="status">{msg("Live")}</span>
        )}
        <span className="flex-1" />
        {text && (
          <>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                ask({
                  label: msg("Job log") + " · " + job.name,
                  context: [
                    reviewWords(request.provider).runNumber(String(pipeline.id)) + " · " + pipeline.sha,
                    job.name + " #" + job.id + " · " + job.status,
                    job.webUrl,
                    text.slice(-16000),
                  ]
                    .filter(Boolean)
                    .join("\n"),
                  prompt: msg("Analyze the job log and suggest a minimal fix. Do not start a pipeline."),
                })
              }
            >
              <MessageSquare />
              {msg("Analyze with agent")}
            </Button>
            <TaskCopyButton text={text} />
          </>
        )}
        <TaskIconButton label={msg("Close job log")} onClick={close}>
          <X />
        </TaskIconButton>
      </div>
      {!!job.steps?.length && (
        <ol className="workflow-steps">
          {job.steps.map((step, index) => (
            <li key={index} data-status={step.status}>
              <PipelineStatus status={step.status} compact />
              <span>{step.name}</span>
              <time>{pipelineDuration(step.duration)}</time>
            </li>
          ))}
        </ol>
      )}
      {query.error && !text ? (
        <Failure provider={request.provider} error={query.error} retry={() => void query.refetch()} />
      ) : query.isPending ? (
        <SkeletonCode className="h-[calc(45vh+35px)]" />
      ) : text ? (
        <>
          {query.error && <Failure provider={request.provider} error={query.error} retry={() => void query.refetch()} />}
          {query.data?.truncated && <div className="gl-page-note">{msg("Showing the end of the job log.")}</div>}
          <JobTrace text={text} truncated={!!query.data?.truncated} positions={positions} jobId={job.id} />
        </>
      ) : (
        <p className="p-3 text-muted-foreground">{!live && running(job.status) ? msg("GitHub publishes the log when the job finishes.") + (auto ? "" : " " + msg("Refresh to check.")) : msg("No job log available.")}</p>
      )}
    </section>
  );
}

function PipelineJobs({
  initialJob,
  active,
  auto,
  positions,
  request,
  pipeline,
  ask,
}: {
  active: boolean;
  auto: boolean;
  initialJob?: number;
  positions: Map<number, number>;
  request: PipelineRequest;
  pipeline: Pipeline;
  ask: Ask;
}) {
  const client = useQueryClient();
  const [picked, pick] = useState<number | undefined>(initialJob);
  const github = request.provider === "GitHub";
  const [display, setDisplay] = useState(github ? "list" : "stages");
  const jobs = useInfiniteQuery({
    queryKey: ["review-inbox", "jobs", request, pipeline.id, pipeline.sha],
    queryFn: ({ pageParam, signal }) =>
      api<JobsPage>(
        "hosted/inbox/pipeline/jobs",
        {
          ...request,
          pipelineId: pipeline.id,
          expectedSha: pipeline.sha,
          pipelinePage: pageParam,
        },
        signal,
      ),
    enabled: active,
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length + 1 : undefined),
    retry: false,
    refetchInterval: (q) => (active && auto && running(pipeline.status) ? (q.state.error || github ? SLOW : LIVE * 2) : false),
  });
  const rows = useMemo(() => uniqueById(jobs.data?.pages.flatMap((page) => page.jobs) ?? []), [jobs.data]);
  const latest = useMemo(() => latestJobs(rows), [rows]);
  const groups = useMemo(() => jobStages(rows), [rows]);
  const verified = jobs.data?.pages[0]?.pipeline;
  const current = verified ?? pipeline;
  useEffect(() => {
    if (active && verified && verified.id === pipeline.id && verified.sha === pipeline.sha)
      syncVerifiedPipeline(client, request, verified, jobs.dataUpdatedAt);
  }, [active, client, request, verified, jobs.dataUpdatedAt, pipeline.id, pipeline.sha]);
  const job =
    picked === undefined
      ? rows.find((row) => latest.has(row.id) && row.status === "failed" && !row.allowFailure)
      : rows.find((row) => row.id === picked);
  const previous = useRef(pipeline.status);
  useEffect(() => {
    if (!active || previous.current === pipeline.status) return;
    previous.current = pipeline.status;
    if (verified?.status !== pipeline.status) void jobs.refetch();
  }, [active, pipeline.status, verified?.status, jobs.refetch]);
  if (jobs.isPending) return <SkeletonRows rows={4} icon detail />;
  if (jobs.error && !jobs.data) return <Failure provider={request.provider} error={jobs.error} retry={() => void jobs.refetch()} />;
  const link = (row: Job) => (
    <button
      type="button"
      className="gl-job"
      data-job-id={row.id}
      key={row.id}
      aria-label={row.name + " #" + row.id + " · " + runStatus(row.status).label}
      aria-pressed={job?.id === row.id}
      onClick={() => pick(row.id)}
    >
      <PipelineStatus status={row.status} compact={display === "stages"} allowFailure={row.allowFailure} />
      <span className="gl-job-name">{row.name}</span>
      {!latest.has(row.id) && <span className="gl-old-job">{msg("Earlier attempt")}</span>}
      {display === "list" && (
        <>
          <span className="gl-job-id">#{row.id}</span>
          <span>{pipelineDuration(row.duration)}</span>
        </>
      )}
    </button>
  );
  return (
    <>
      <div className="gl-pipeline-meta">
        {current.username && <b>@{current.username}</b>}
        {current.ref && (
          <span>
            <GitBranch />
            <code>{current.ref}</code>
          </span>
        )}
        <code>{current.sha.slice(0, 8)}</code>
        {current.duration != null && (
          <span>
            <Clock3 />
            {pipelineDuration(current.duration)}
          </span>
        )}
        {current.createdAt && <time dateTime={current.createdAt}>{formatRelativeDate(current.createdAt, "en")}</time>}
        <span className="flex-1" />
        <ToggleGroup
          type="single"
          variant="outline"
          size="toolbar-compact"
          value={display}
          aria-label={github ? msg("Workflow view") : msg("Pipeline view")}
          onValueChange={(v) => {
            if (!v) return;
            if (v === "stages" && job && !latest.has(job.id)) pick(undefined);
            setDisplay(v);
          }}
        >
          <ToggleGroupItem value="stages" aria-label={msg("Stages")}>
            <Hint label={msg("Stages")}><span className="flex"><Workflow /></span></Hint>
          </ToggleGroupItem>
          <ToggleGroupItem value="list" aria-label={msg("Jobs")}>
            <Hint label={msg("Jobs")}><span className="flex"><List /></span></Hint>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="review-jobs" data-side={github && !!job && display === "list" || undefined}>
      <div className="min-w-0">
      {!!groups.length && (
        <div className="gl-stages scrollbar-sleek" data-layout={display}>
          {groups.map(([name, members]) => (
            <section key={name}>
              <h4>{name}</h4>
              {members.filter((row) => display === "list" || latest.has(row.id)).map(link)}
            </section>
          ))}
        </div>
      )}
      {rows.length > latest.size && display === "stages" && (
        <Button size="xs" variant="ghost-muted" onClick={() => setDisplay("list")}>
          {msg("Show earlier attempts")} ({rows.length - latest.size})
        </Button>
      )}
      {!rows.length && <p className="p-4 text-muted-foreground">{reviewWords(request.provider).noJobs}</p>}
      {jobs.error && <Failure provider={request.provider} error={jobs.error} retry={() => void jobs.refetch()} />}
      {jobs.hasNextPage && (
        <Button size="xs" variant="outline" disabled={jobs.isFetching} onClick={() => void jobs.fetchNextPage()}>
          {msg("Load more jobs")}
        </Button>
      )}
      </div>
      {job && (
        <JobLog
          key={job.id}
          active={active}
          auto={auto}
          positions={positions}
          request={request}
          pipeline={pipeline}
          job={job}
          ask={ask}
          close={() => pick(0)}
        />
      )}
      </div>
    </>
  );
}

export function GitLabPipelines({
  active,
  history,
  request,
  item,
  ask,
  checks,
  headRepo,
  initialRun,
}: {
  initialRun?: { run: number; job?: number };
  headRepo?: string;
  checks: NonNullable<Detail["checks"]>;
  active: boolean;
  history: ReturnType<typeof usePipelineHistory>;
  request: PipelineRequest;
  item: Task;
  ask: Ask;
}) {
  const client = useQueryClient();
  const words = reviewWords(request.provider);
  const lab = request.provider === "GitLab";
  const [positions] = useState(() => new Map<number, number>());
  const [selection, select] = useState<number | undefined>(initialRun?.run);
  const [operation, confirm] = useState<Operation>();
  const [notice, setNotice] = useState("");
  const first = history.latest.data;
  const rows = history.rows;
  const { latest } = history;
  useEffect(() => {
    if (!lab && active && latest.data && latest.isStale && !latest.isFetching) void latest.refetch();
  }, [lab, active]);
  const current = rows.find((p) => p.id === selection) ??
    (lab ? undefined : rows.find((p) => p.sha === item.headSha)) ?? rows[0];
  const key = ["review-inbox", "pipeline-action", request];
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const pending = useRef(false);
  const mutation = useMutation({
    mutationKey: key,
    networkMode: "always",
    retry: false,
    mutationFn: (command: Operation) =>
      api<Pipeline>("hosted/inbox/pipeline/" + command.kind, {
        ...request,
        expectedSha: command.sha,
        pipelineId: command.id,
      }),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["review-inbox", "pipelines", request] }),
        client.invalidateQueries({ queryKey: ["review-inbox", "jobs", request] }),
        client.invalidateQueries({ queryKey: ["review-inbox", "queue"] }),
        client.invalidateQueries({ queryKey: ["review-inbox", "detail", request] }),
        client.invalidateQueries({ queryKey: ["review-inbox", "card", request] }),
        client.invalidateQueries({ queryKey: ["hosted-reviews"] }),
      ]);
    },
  });
  const retry = operation?.kind === "retry";
  const canRetry = !!current?.canRetry && !!current.sha;
  const canRun = !!first?.headSha && first.canRun;
  const stale =
    !!operation &&
    (retry
      ? !canRetry || operation.id !== current?.id || operation.sha !== current?.sha
      : !canRun || operation.sha !== first?.headSha);
  const blocked = busy || !!history.error || history.loading || !!history.waiting;
  async function submit() {
    if (!operation || blocked || stale || pending.current || client.isMutating({ mutationKey: key })) return;
    pending.current = true;
    setNotice("");
    confirm(undefined);
    try {
      const result = await mutation.mutateAsync(operation);
      history.track(result, operation.kind === "retry" ? current?.status : undefined);
      select(result.id);
      setNotice(
        operation.kind === "retry"
          ? words.retried(result.id)
          : msg("Pipeline #{{id}} created.", { id: result.id }),
      );
    } catch {
      setNotice(words.checkHistory);
    } finally {
      pending.current = false;
    }
  }
  return (
    <div className="review-scroll scrollbar-sleek gl-ci-scroll" hidden={!active} inert={!active}>
      <div className="gl-pipelines">
        {!lab && <WorkflowApproval runs={rows} request={request} task={item} repo={headRepo} />}
        <div className="gl-pipeline-bar">
          {!!rows.length && (
            <SelectField
              size="xs"
              aria-label={words.run}
              disabled={busy}
              value={current.id}
              onValueChange={(v) => {
                select(Number(v));
                setNotice("");
                mutation.reset();
              }}
              options={rows.map((p) => ({
                value: p.id,
                label: (
                  <span>
                    {p.name && p.name + " · "}#{p.id} · {p.sha.slice(0, 8)}
                    <span className="gl-option-status"> · {runStatus(p.status).label}</span>
                  </span>
                ),
              }))}
            />
          )}
          {history.hasNextPage && (
            <Button size="xs" variant="ghost-muted" disabled={blocked} onClick={() => void history.fetchNextPage()}>
              {words.olderRuns}
            </Button>
          )}
          {current &&
            (current.webUrl ? (
              <Hint label={words.openRun}>
                <button
                  type="button"
                  className="gl-pipeline-link"
                  aria-label={words.openRun}
                  onClick={() => void browse(current.webUrl)}
                >
                  <PipelineStatus status={current.status} />
                </button>
              </Hint>
            ) : (
              <PipelineStatus status={current.status} />
            ))}
          <div className="gl-pipeline-actions">
            {!lab && (
              <Hint label={msg("Checks runs, jobs and logs every 15 seconds while a workflow is running. Each check counts towards your GitHub API limit.")}>
                <label className="gl-auto-refresh">
                  <Switch checked={history.auto} onCheckedChange={history.setAuto} aria-label={msg("Auto-refresh")} />
                  <span>{msg("Auto-refresh")}</span>
                  <small>{msg("uses the API limit")}</small>
                </label>
              </Hint>
            )}
            <RefreshButton
              size="icon-toolbar"
              variant="ghost-muted"
              aria-label={words.refreshRuns}
              onRefresh={() =>
                Promise.all([
                  history.refetch(),
                  client.invalidateQueries({ queryKey: ["review-inbox", "jobs", request] }),
                  client.invalidateQueries({ queryKey: ["review-inbox", "job-trace", request] }),
                ])
              }
            />
            {current && (
              <Button
                variant="outline"
                size="toolbar"
                aria-label={words.retryRun}
                disabled={blocked || !canRetry}
                onClick={() => confirm({ kind: "retry", sha: current.sha, id: current.id, ref: current.ref })}
              >
                <RotateCw />
                {msg("Retry")}
              </Button>
            )}
            {lab && (
              <Button
                size="toolbar"
                disabled={blocked || !canRun}
                onClick={() =>
                  confirm({
                    kind: "create",
                    sha: first!.headSha,
                    ref: first!.sourceBranch,
                  })
                }
              >
                <Play />
                {msg("Run pipeline")}
              </Button>
            )}
          </div>
        </div>
        {mutation.error && (
          <p className="text-destructive" role="alert">
            {formatHostedError(request.provider, mutation.error)}
          </p>
        )}
        {notice && (
          <p role="status" className="gl-page-note">
            {notice}
          </p>
        )}
        {lab && first?.fork && (
          <p className="gl-page-note">{msg("For fork merge requests, use GitLab to run a new pipeline.")}</p>
        )}
        {history.error && <Failure provider={request.provider} error={history.error} retry={() => void history.refetch()} />}
        {history.latest.isPending ? (
          <SkeletonRows rows={5} detail icon />
        ) : history.waiting && history.waiting === current?.id ? (
          <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground" role="status">
            {history.exhausted
              ? words.exhausted
              : words.waiting}
            {history.exhausted && (
              <Button variant="outline" size="xs" onClick={() => void history.refetch()}>
                {msg("Refresh")}
              </Button>
            )}
          </div>
        ) : current?.needsApproval ? (
          <p className="py-4 text-muted-foreground">{msg("Waiting for a maintainer to approve this workflow.")}</p>
        ) : current ? (
          <PipelineJobs
            key={current.id}
            initialJob={initialRun?.run === current.id ? initialRun.job : undefined}
            active={active}
            auto={history.auto}
            positions={positions}
            request={request}
            pipeline={current}
            ask={ask}
          />
        ) : (
          !history.error && <p className="py-6 text-muted-foreground">{words.noRuns}</p>
        )}
        {!lab && checks.length > 0 && (
          <section className="gl-other-checks" aria-label={msg("Other checks")}>
            <h4>{msg("Other checks")}</h4>
            {checks.map((check) => (
              <button key={check.id ?? check.name} type="button" className="gl-job" disabled={!check.url} onClick={() => check.url && void browse(check.url)}>
                <PipelineStatus status={check.status} compact />
                <span className="gl-job-name">{check.name}</span>
              </button>
            ))}
          </section>
        )}
      </div>
      {active && operation && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) confirm(undefined);
          }}
        >
          <DialogContent size="form" showCloseButton aria-describedby={undefined}>
            <DialogTitle>
              {retry ? words.retryQuestion(operation.id!) : msg("Run a new merge request pipeline?")}
            </DialogTitle>
            <DialogBody className="grid gap-3">
              <strong className="break-all font-medium">
                {item.repo} {item.id}
              </strong>
              <code className="break-all">
                {operation.ref} · {operation.sha.slice(0, 12)}
              </code>
              <p>
                {retry
                  ? words.retryScope
                  : msg("GitLab will create a new pipeline for this merge request.")}
              </p>
              {stale && (
                <p role="alert" className="text-destructive">
                  {words.changed}
                </p>
              )}
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => confirm(undefined)}>
                {msg("Cancel")}
              </Button>
              <Button disabled={blocked || stale} onClick={() => void submit()}>
                {retry ? words.retryRun : msg("Run pipeline")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
