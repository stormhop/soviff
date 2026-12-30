import { useState } from "react";
import { CircleCheck, CircleDot, Eye, GitCommitHorizontal, GitMerge, Sparkles, Tag } from "lucide-react";
import { reportError } from "../../../shared/api/activity";
import { msg } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { browse, type Task } from "../data";
import { formatRelativeDate } from "../jira/helpers";
import { GitLabPerson, PipelineStatus, runStatus } from "../gitlab/GitLabBits";
import { GitLabApproval } from "../gitlab/GitLabApproval";
import type { Pipeline } from "../gitlab/pipelines";
import type { AgentMaterial } from "../gitlab/ReviewAgent";
import type { Detail, ReviewRequest } from "../ReviewInbox";
import { TaskMarkdown } from "../TaskMarkdown";
import { githubEmoji, ReactionBar } from "./ReactionBar";
import { MergeAction, WorkflowApproval } from "./ReviewOperations";
import { useReviewCommand, type PullEvent, type PullInfo, type ReviewReaction } from "./review-actions";

export function PullReactions({
  values,
  request,
  id,
}: {
  values?: ReviewReaction[];
  request: ReviewRequest;
  id?: string;
}) {
  const post = useReviewCommand(request);
  return (
    <ReactionBar
      values={(values ?? []).map(({ content, count, mine }) => ({ name: content, count, mine }))}
      faces={githubEmoji}
      busy={post.busy}
      error={post.error || undefined}
      onToggle={(text, mine) => post.submit({ kind: "pull", action: mine ? "unreact" : "react", id, text })}
    />
  );
}

export function PullDescription({ task, request, pull }: { task: Task; request: ReviewRequest; pull?: PullInfo }) {
  return (
    <article className="pull-description">
      {task.author && <GitLabPerson user={task.author} item={task} />}
      <div>
        {(task.author || task.created) && (
          <header>
            <strong>{task.author}</strong>
            {task.created && (
              <time dateTime={task.created}>
                {formatRelativeDate(task.created, "en")}
              </time>
            )}
            {pull?.authorAssociation === "FIRST_TIME_CONTRIBUTOR" && (
              <span className="pull-tag">{msg("First-time contributor")}</span>
            )}
          </header>
        )}
        <div className="gl-description">
          {task.body ? (
            <TaskMarkdown content={task.body} url={task.url} compactLinks />
          ) : (
            <i>{msg("No description provided.")}</i>
          )}
          {pull && <PullReactions values={pull.reactions} request={request} />}
        </div>
      </div>
    </article>
  );
}

export function PullEventRow({ event, commits }: { event: PullEvent; commits: () => void }) {
  const messages: Record<string, [typeof GitMerge, string | undefined]> = {
    PullRequestCommit: [GitCommitHorizontal, event.text],
    ReadyForReviewEvent: [Eye, msg("marked this pull request ready for review")],
    ConvertToDraftEvent: [CircleDot, msg("converted this pull request to a draft")],
    MergedEvent: [GitMerge, msg("merged this pull request")],
    ClosedEvent: [CircleCheck, msg("closed this pull request")],
    ReopenedEvent: [CircleDot, msg("reopened this pull request")],
    LabeledEvent: [Tag, msg("added the label {{label}}", { label: event.text })],
    UnlabeledEvent: [Tag, msg("removed the label {{label}}", { label: event.text })],
  };
  if (!messages[event.kind]) return null;
  const [Icon, label] = messages[event.kind];
  return (
    <div className="pull-event">
      <Icon />
      <strong>{event.actor}</strong>
      <span>{label}</span>
      <time dateTime={event.at}>{formatRelativeDate(event.at, "en")}</time>
      {event.ref && (
        <button type="button" onClick={commits}>
          {event.ref.slice(0, 7)}
        </button>
      )}
    </div>
  );
}

export function PullSummary({
  request,
  task,
  review,
  runs,
  open,
  onChecks,
  onThreads,
  ask,
  error,
}: {
  onThreads: () => void;
  ask: (material: AgentMaterial) => void;
  request: ReviewRequest;
  task: Task;
  review: Detail;
  runs: Pipeline[];
  open: number;
  onChecks: (workflow?: { run: number; job?: number }) => void;
  error?: string;
}) {
  const pull = review.pull;
  const checks = pull?.checks ?? review.checks ?? [];
  const waiting = runs.filter((run) => run.needsApproval && run.sha === task.headSha);
  const failed = checks.filter((check) => check.required && !["success", "skipped"].includes(check.status));
  const attention = checks.filter((check) => !["success", "skipped"].includes(check.status));
  const broken = checks.filter((check) => runStatus(check.status).tone === "failed");
  const summary = !checks.length ? msg("No checks")
    : broken.length ? msg("{{count}} of {{total}} checks failed", { count: broken.length, total: checks.length })
      : attention.length ? msg("{{count}} of {{total}} checks have not finished", { count: attention.length, total: checks.length })
        : msg("All {{count}} checks passed", { count: checks.length, defaultValue_one: "The check passed" });
  const [all, showAll] = useState(false);
  const listed = all ? checks : attention;
  const live = ["open", "draft"].includes(task.state.toLowerCase());
  return (
      <section className="gl-summary pull-summary">
        {live && <WorkflowApproval runs={runs} request={request} task={task} repo={pull?.headRepo} />}
        <div className="pull-check-header">
          <PipelineStatus status={waiting.length ? "approval" : task.checks || "none"} compact />
          <strong>{summary}</strong>
          {attention.length < checks.length && (
            <button type="button" className="pull-check-toggle" aria-expanded={all} onClick={() => showAll(!all)}>
              {all ? msg("Show fewer") : msg("Show all")}
            </button>
          )}
          <button type="button" className="ml-auto text-primary hover:text-primary/80" onClick={() => onChecks()}>
            {msg("View checks")}
          </button>
        </div>
        {!!listed.length && (
          <ul className="pull-check-list scrollbar-sleek">
            {listed.map((check) => (
              <li key={check.id ?? check.name}>
                <button
                  type="button"
                  onClick={() => {
                    const target = check.url?.match(/\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/);
                    if (target)
                      onChecks({ run: Number(target[1]), job: target[2] ? Number(target[2]) : undefined });
                    else if (!check.url) onChecks();
                    else void browse(check.url).catch(reportError);
                  }}
                >
                  <PipelineStatus status={check.status} compact />
                  <strong>{check.name}</strong>
                  <span>{runStatus(check.status).label}</span>
                  {check.required && <span className="pull-tag">{msg("Required")}</span>}
                </button>
                {broken.includes(check) && (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={() => ask({
                      label: check.name,
                      context: [check.name, runStatus(check.status).label, check.url].filter(Boolean).join("\n"),
                      prompt: msg("Find out why this check failed and suggest a fix."),
                    })}
                  >
                    <Sparkles />
                    {msg("Fix with agent")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="px-3 py-2 text-destructive" role="alert">
            {error}
          </p>
        )}
        <GitLabApproval review={review} task={task} request={request} open={open} onThreads={onThreads} />
        {pull && live && (
          <MergeAction
            request={request}
            task={task}
            pull={pull}
            ready={pull.canMerge && !waiting.length && !failed.length}
          />
        )}
      </section>
  );
}
