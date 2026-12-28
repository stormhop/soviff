import { useState } from "react";
import { CircleCheck, CircleDot, Eye, GitCommitHorizontal, GitMerge, SmilePlus, Tag } from "lucide-react";
import { reportError } from "../../../shared/api/activity";
import { msg } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { browse, type Task } from "../data";
import { formatRelativeDate } from "../jira/helpers";
import { GitLabPerson, PipelineStatus, runStatus } from "../gitlab/GitLabBits";
import { GitLabApproval } from "../gitlab/GitLabApproval";
import type { Pipeline } from "../gitlab/pipelines";
import type { Detail, ReviewRequest } from "../ReviewInbox";
import { TaskMarkdown } from "../TaskMarkdown";
import { MergeAction, PullActions, WorkflowApproval } from "./ReviewOperations";
import { useReviewCommand, type PullEvent, type PullInfo, type ReviewReaction } from "./review-actions";

const emoji: Record<string, string> = {
  THUMBS_UP: "👍",
  THUMBS_DOWN: "👎",
  LAUGH: "😄",
  HOORAY: "🎉",
  CONFUSED: "😕",
  HEART: "❤️",
  ROCKET: "🚀",
  EYES: "👀",
};

export function PullReactions({
  values,
  request,
  id,
}: {
  values?: ReviewReaction[];
  request: ReviewRequest;
  id?: string;
}) {
  const [open, show] = useState(false);
  const post = useReviewCommand(request);
  function toggle(content: string) {
    show(false);
    const mine = values?.some((item) => item.content === content && item.mine);
    post.submit({ kind: "pull", action: mine ? "unreact" : "react", id, text: content });
  }
  return (
    <div className="gl-reactions pull-reactions" role="group" aria-label={msg("Reactions")}>
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger asChild>
          <Button size="icon-xs" variant="ghost-muted" aria-label={msg("Add reaction")} disabled={post.busy}>
            <SmilePlus />
          </Button>
        </PopoverTrigger>
        <PopoverContent tone="panel" align="start" className="gl-reaction-menu">
          {Object.entries(emoji).map(([name, face]) => (
            <button type="button" key={name} onClick={() => toggle(name)} disabled={post.busy}>
              {face}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      {values?.map(({ content, count, mine }) => (
        <button
          type="button"
          key={content}
          className="gl-reaction"
          aria-pressed={mine}
          onClick={() => toggle(content)}
          disabled={post.busy}
        >
          {emoji[content]} {count}
        </button>
      ))}
      {post.error && (
        <p role="alert" className="text-destructive">
          {post.error}
        </p>
      )}
    </div>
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
                {msg("commented")} {formatRelativeDate(task.created, "en")}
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
  error,
}: {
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
  const live = ["open", "draft"].includes(task.state.toLowerCase());
  return (
    <>
      <section className="gl-summary pull-summary">
        <GitLabApproval review={review} task={task} request={request} open={open} />
        {live && <WorkflowApproval runs={runs} request={request} task={task} repo={pull?.headRepo} />}
        <div className="pull-check-header">
          <PipelineStatus status={waiting.length ? "approval" : task.checks || "none"} compact />
          <strong>
            {msg("Checks")}
            {!!checks.length && " · " + checks.length}
          </strong>
          <button type="button" className="ml-auto text-primary hover:underline" onClick={() => onChecks()}>
            {msg("View checks")}
          </button>
        </div>
        {!!checks.length && (
          <ul className="pull-check-list scrollbar-sleek">
            {checks.map((check) => (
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
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="px-3 py-2 text-destructive" role="alert">
            {error}
          </p>
        )}
        {pull && live && (
          <MergeAction
            request={request}
            task={task}
            pull={pull}
            ready={pull.canMerge && !waiting.length && !failed.length}
          />
        )}
      </section>
      {pull && <PullActions request={request} task={task} pull={pull} />}
    </>
  );
}
