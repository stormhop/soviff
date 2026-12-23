import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { useQuery } from "@tanstack/react-query";
import {
  Maximize2,
  Minimize2,
  GitPullRequest,
  ExternalLink,
  MessagesSquare,
  Loader2,
  CheckCircle2,
  CircleAlert,
  Clock3,
  GitBranch,
  Users,
  UserRoundCheck,
  Check,
  X,
} from "lucide-react";
import { TaskIconButton, TaskMarkdown } from "./TaskMarkdown";
import { ReviewDiscussion, threadLocation, type Thread } from "./ReviewDiscussion";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { msg } from "../../shared/i18n/use-translate";
import { api } from "../../shared/api/client";
import { Button } from "../../shared/ui/button";
import { RailPageViews } from "../rail-page/RailPage";
import { browse, type Task } from "./data";
import { formatRelativeDate } from "./jira/helpers";
import { TaskEmpty } from "./TaskEmpty";
import { formatHostedError } from "./hosted-error";
import { ReviewDiff } from "./ReviewDiff";
import type { AttachedWorkspaceInfo } from "./GitHubTaskList";

import "./reviews.css";

type Props = {
  openJira?: (key: string) => void;
  provider: string;
  accountId: string;

  start: (task: Task) => void;
  attached: (task: Task) => AttachedWorkspaceInfo | null;
  openWorkspace: (id: string) => void;
};
export type ReviewRequest = { provider: string; account: { siteId: string }; name: string; offset: number };
type Detail = {
  title?: string;
  headRefName: string;
  reviewers: string[];
  approvals: number;
  comments: Thread[] | null;
  checks: { name: string; status: string; url: string }[] | null;
};
type Entry = Task & { openThreads?: number };
const reviewKey = (entry: Entry) => entry.url;
export function useReviewQueue(
  enabled: boolean,
  provider: string,
  accountId: string,
  projectId: string,
  projectIds: string[] | undefined,
  search: string,
  scope: string,
  page: number,
) {
  const params = {
    provider,
    account: { siteId: accountId },
    projectId,
    projectIds,
    query: search,
    action: scope,
    offset: page,
  };
  return useQuery({
    queryKey: ["review-inbox", "queue", params],
    queryFn: ({ signal }) => api<Entry[]>("hosted/inbox", params, signal),
    placeholderData: (previous, previousQuery) => {
      const last = previousQuery?.queryKey[2] as typeof params | undefined;
      return last?.provider === provider && last.account.siteId === accountId &&
        last.projectIds?.join() === projectIds?.join() ? previous : undefined;
    },
    retry: false,
    enabled,
  });
}

export function ReviewInbox({
  query,
  only,
  filtered,
  scope,
  clear,
  broaden,
  ...props
}: Props & {
  query: ReturnType<typeof useReviewQueue>;
  only: boolean;
  filtered: boolean;
  scope: string;
  clear: () => void;
  broaden: () => void;
}) {
  const [expanded, expand] = useState(false);
  const [selected, select] = useState("");
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const keyboard = useRef(false);
  const rows = useMemo(() => (query.data ?? [])
    .filter((x) => !only || x.openThreads)
    .sort((a, b) => Number(!!b.openThreads) - Number(!!a.openThreads)), [query.data, only]);
  const item = rows.find((x) => x.url === selected) ?? rows[0];
  useLayoutEffect(() => {
    if (!keyboard.current) return;
    keyboard.current = false;
    viewport?.querySelector<HTMLButtonElement>(".review-row[aria-current=true]")?.focus();
  }, [viewport, item]);
  const lab = props.provider === "GitLab";
  if (query.error)
    return (
      <TaskEmpty
        kind="error"
        title={msg("Could not load reviews")}
        description={formatHostedError(props.provider, query.error)}
        action={msg("Retry")}
        onAction={() => void query.refetch()}
      />
    );
  if (query.isPending)
    return (
      <div role="status" className="loading-cue grid flex-1 place-items-center text-muted-foreground">
        <Loader2 aria-label={msg("Loading…")} className="size-5 animate-spin" />
      </div>
    );
  if (!item) {
    if (filtered || only)
      return (
        <TaskEmpty
          kind="search"
          title={only ? msg("No open threads") : msg("No matching reviews")}
          description={msg("Try adjusting your search or filters.")}
          action={msg("Reset filters")}
          onAction={clear}
        />
      );
    const title =
      scope === "review"
        ? msg("No reviews requested")
        : scope === "assigned"
          ? msg("No reviews assigned to you")
          : lab
            ? msg("No open merge requests")
            : msg("No open pull requests");
    return (
      <TaskEmpty
        kind="reviews"
        title={title}
        description={
          scope === "review"
            ? lab
              ? msg("Merge requests that need your review will appear here.")
              : msg("Pull requests that need your review will appear here.")
            : msg("Choose a different review queue to see more results.")
        }
        action={
          scope === "author"
            ? msg("Review requested")
            : lab
              ? msg("Show my merge requests")
              : msg("Show my pull requests")
        }
        onAction={broaden}
      />
    );
  }
  return (
    <div className="review-split" data-expanded={expanded} data-stale={query.isPlaceholderData || undefined}>
      <div
        ref={setViewport}
        className="review-queue scrollbar-sleek"
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          const n = rows.indexOf(item) + (e.key === "ArrowDown" ? 1 : -1);
          if (rows[n]) {
            keyboard.current = true;
            select(rows[n].url);
          }
        }}
      >
        <VirtualizedList
          rows={rows}
          scrollElement={viewport}
          activeRowKey={item.url}
          getRowKey={reviewKey}
          estimateRowHeightPx={74}
          renderRow={(x) => (
            <button
              key={x.url}
              className="review-row"
              data-ci={
                /failed|failure|error/i.test(x.checks ?? "")
                  ? "failed"
                  : /success|passed/i.test(x.checks ?? "")
                    ? "passed"
                    : ""
              }
              aria-current={x === item}
              onClick={() => select(x.url)}
            >
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <GitPullRequest className="size-3.5 shrink-0 text-status-success" />
                <span className="review-repo">{x.repo}</span>
                <span className="shrink-0 font-mono text-2xs">{x.id}</span>
                <time className="ml-auto shrink-0 text-2xs" dateTime={x.updated}>
                  {formatRelativeDate(x.updated)}
                </time>
              </span>
              <strong className="line-clamp-2 text-ui leading-[17px] font-medium">
                {x.state === "Draft" && !/^draft:/i.test(x.title) ? msg("Draft") + " · " : ""}
                {x.title}
              </strong>
              <span className="flex items-center gap-2 text-2xs leading-4 text-muted-foreground">
                <span className="flex-1 truncate">{x.author}</span>
                {x.checks && (
                  <span className="review-ci inline-flex items-center gap-1" aria-label={"CI " + x.checks}>
                    {/failed|failure|error/i.test(x.checks) ? (
                      <X className="size-3" />
                    ) : /success|passed/i.test(x.checks) ? (
                      <Check className="size-3" />
                    ) : (
                      <Clock3 className="size-3" />
                    )}
                    CI
                  </span>
                )}
                {!!x.openThreads && (
                  <span className="flex items-center gap-1 text-primary">
                    <MessagesSquare className="size-3" />
                    {x.openThreads}
                  </span>
                )}
              </span>
            </button>
          )}
        />
      </div>
      <ReviewPanel
        expanded={expanded}
        expand={expand}
        key={props.accountId + item.url}
        {...props}
        item={item}
      />
    </div>
  );
}

export function ReviewPanel({
  openJira,
  item,
  provider,
  accountId,
  start,
  attached,
  openWorkspace,
  expanded,
  expand,
}: Props & { item: Entry; expanded?: boolean; expand?: (value: boolean) => void }) {
  const request = { provider, account: { siteId: accountId }, name: item.repo!, offset: item.number };
  const q = useQuery({
    queryKey: ["review-inbox", "detail", request],
    queryFn: ({ signal }) => api<Detail>("hosted/inbox/detail", request, signal),
    retry: false,
  });
  const [view, setView] = useState("threads");
  const [location, setLocation] = useState<{ path: string; line?: number }>();
  const [filter, setFilter] = useState<{ path: string; previous?: string; line?: number }>();
  const review = q.data;
  const task = { ...item, branch: review?.headRefName || item.branch };
  const workspace = attached(task);
  const key = ((task.branch ?? "") + " " + item.title + " " + item.body)
    .match(/\b[A-Z][A-Z0-9_]+-\d+\b/i)?.[0]
    .toUpperCase();
  const comments = review?.comments ?? [];
  const matches = (thread: Thread) =>
    !filter ||
    ((thread.path === filter.path || thread.path === filter.previous) &&
      (!filter.line || threadLocation(thread).line === filter.line));
  const workspaceLabel = workspace ? msg("Open workspace") : msg("Start workspace");
  return (
    <section className="review-detail">
      <header className="review-heading">
        <div className="flex min-w-0 items-center gap-1">
          <div className="mr-auto flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <span className="review-repo font-medium">{item.repo}</span>
            <span className="shrink-0 font-mono">{item.id}</span>
            {key && openJira && (
              <Button variant="link" size="xs" className="review-jira" onClick={() => openJira(key)}>
                <span className="truncate">{key}</span>
              </Button>
            )}
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="xs"
                variant="outline"
                aria-label={workspaceLabel}
                onClick={() => (workspace ? openWorkspace(workspace.id) : start(task))}
              >
                <GitBranch className="size-3.5" />
                <span className="review-workspace-label">{msg("Workspace")}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{workspaceLabel}</TooltipContent>
          </Tooltip>
          <TaskIconButton label={msg("Open in browser")} onClick={() => void browse(item.url)}>
            <ExternalLink className="size-3.5" />
          </TaskIconButton>
          {expand && (
            <TaskIconButton
              label={expanded ? msg("Back to reviews") : msg("Expand")}
              onClick={() => expand(!expanded)}
            >
              {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </TaskIconButton>
          )}
        </div>
        <h2 className="my-1 select-text text-heading leading-5 font-semibold">
          {review?.title || item.title}
        </h2>
        <div className="review-meta">
          {item.author && <span className="min-w-0 truncate font-medium text-foreground">{item.author}</span>}
          {task.branch && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="min-w-0">
                  <GitBranch />
                  <code className="truncate select-text text-2xs">{task.branch}</code>
                </span>
              </TooltipTrigger>
              <TooltipContent>{task.branch}</TooltipContent>
            </Tooltip>
          )}
          {review && (
            <span className="shrink-0">
              <UserRoundCheck className={review.approvals ? "text-status-success" : ""} />
              {msg("Approvals")} {review.approvals}
            </span>
          )}
          {!!review?.reviewers?.length && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="min-w-0">
                  <Users aria-label={msg("Reviewers")} />
                  <span className="truncate">{review.reviewers.join(", ")}</span>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {msg("Reviewers")} · {review.reviewers.join(", ")}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </header>
      <div className="review-tabs">
        <RailPageViews
          label={msg("Review details")}
          value={view}
          onValueChange={(v) => {
            setView(v);
            setFilter(undefined);
            if (v === "diff" && !location) setLocation({ path: "" });
          }}
          items={[
            {
              value: "threads",
              label: (
                <>
                  {msg("Discussions")}
                  {review && <span className="review-count">{comments.length}</span>}
                </>
              ),
            },
            { value: "diff", label: msg("Changes") },
            {
              value: "checks",
              label: (
                <>
                  {msg("Checks")}
                  {review && <span className="review-count">{review.checks?.length ?? 0}</span>}
                </>
              ),
            },
            { value: "description", label: msg("Description") },
          ]}
        />
      </div>
      {location && (
        <div className="flex min-h-0 flex-1 flex-col" hidden={view !== "diff"}>
          <ReviewDiff
            request={request}
            location={location}
            threads={comments}
            discussions={(path, previous, line) => {
              setFilter({ path, previous, line });
              setView("threads");
            }}
          />
        </div>
      )}
      <div className="review-scroll scrollbar-sleek" hidden={view !== "threads"}>
        {filter && (
          <div className="mb-2 flex min-w-0 items-center gap-1.5">
            <Button size="xs" variant="outline" onClick={() => setFilter(undefined)}>
              {msg("All discussions")}
            </Button>
            <code className="truncate text-2xs text-muted-foreground">
              {filter.path}
              {filter.line ? ":" + Math.abs(filter.line) : ""}
            </code>
          </div>
        )}
        {q.error ? (
          <p role="alert">{formatHostedError(provider, q.error)}</p>
        ) : !review ? (
          <span className="loading-cue">{msg("Loading…")}</span>
        ) : (
          comments.map((c) => (
            <ReviewDiscussion
              key={c.id}
              request={request}
              thread={c}
              hidden={!matches(c)}
              owner={item.author}
              url={item.url}
              showDiff={(line) => {
                setLocation({ path: c.path, line });
                setView("diff");
              }}
              start={() =>
                start({
                  ...task,
                  body: [msg("Fix in workspace"), c.path, c.context, c.text, item.url]
                    .filter(Boolean)
                    .join("\n"),
                })
              }
            />
          ))
        )}
        {review && !comments.some(matches) && (
          <p className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
            <CheckCircle2 className="size-4 text-status-success" />
            {msg("No open threads")}
          </p>
        )}
      </div>
      {view === "description" && (
        <div className="review-scroll scrollbar-sleek">
          {item.body ? (
            <TaskMarkdown content={item.body} url={item.url} compactLinks />
          ) : (
            msg("No description provided.")
          )}
        </div>
      )}
      {view === "checks" && (
        <div className="review-scroll scrollbar-sleek">
          {q.error ? (
            <p role="alert">{formatHostedError(provider, q.error)}</p>
          ) : !review ? (
            <span className="loading-cue">{msg("Loading…")}</span>
          ) : review.checks?.length ? (
            review.checks.map((c, i) => (
              <button
                key={i}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left enabled:hover:bg-muted"
                disabled={!c.url}
                onClick={() => void browse(c.url)}
              >
                {/^(passed|success)$/i.test(c.status) ? (
                  <CheckCircle2 className="size-3.5 shrink-0 text-status-success" />
                ) : c.status === "pending" ? (
                  <Clock3 className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <CircleAlert className="size-3.5 shrink-0 text-destructive" />
                )}
                {c.name}
                <span className="ml-auto text-muted-foreground">{c.status}</span>
              </button>
            ))
          ) : (
            msg("No checks")
          )}
        </div>
      )}
    </section>
  );
}
