import { ShellHistory } from "../../../shared/ui/shell-history";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CircleCheck, CircleDot, Maximize2, MessageSquare } from "lucide-react";
import { reportError } from "../../../shared/api/activity";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { RefreshButton } from "../../../shared/ui/refresh-icon";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { browse, issueStateLabel, type Participant, type Task } from "../data";
import { GitLabLabels, GitLabPerson } from "../gitlab/GitLabBits";
import { GitLabMedia, mergeParticipants } from "../gitlab/media";
import { reactionEmoji } from "../gitlab/merge-card";
import { IssueChat } from "../gitlab/ReviewAgent";
import { formatHostedError } from "../hosted-error";
import { formatRelativeDate } from "../jira/helpers";
import { githubEmoji, ReactionBar, type ItemReaction } from "../review/ReactionBar";
import { linkedIssue, ReviewLinks } from "../review/review-links";
import { ReviewComment } from "../ReviewComment";
import type { ReviewRequest } from "../ReviewInbox";
import { TaskCopyButton, TaskIconButton, TaskMarkdown } from "../TaskMarkdown";
import { useEscapeBack } from "../use-escape-back";
import type { AttachedWorkspaceInfo } from "../use-task-workspaces";
import { openIssue } from "./open-issue";
import "../reviews.css";
import "../gitlab/gitlab.css";
import "../review/review.css";
import "./issue.css";

type IssueComment = {
  id: string;
  author: string;
  body: string;
  url?: string;
  created: string;
  reactions?: ItemReaction[];
};
type Discussion = {
  participants?: Record<string, Participant>;
  reactions: ItemReaction[];
  comments: IssueComment[];
  partial?: boolean;
};

export function IssueState({ state, compact }: { state: string; compact?: boolean }) {
  const closed = state.toLowerCase() === "closed";
  const Icon = closed ? CircleCheck : CircleDot;
  if (compact)
    return (
      <Hint label={issueStateLabel(state)}>
        <span className="gl-state gl-icon" data-tone={closed ? "merged" : "success"} role="img" aria-label={issueStateLabel(state)}><Icon /></span>
      </Hint>
    );
  return (
    <span className="gl-state" data-tone={closed ? "merged" : "success"}>
      <Icon />
      {issueStateLabel(state)}
    </span>
  );
}

function IssueReactions({
  request,
  discussionKey,
  values,
  comment = "",
}: {
  request: ReviewRequest;
  discussionKey: readonly unknown[];
  values: ItemReaction[];
  comment?: string;
}) {
  const client = useQueryClient();
  const post = useMutation({
    mutationKey: ["issue-reaction", request, comment],
    networkMode: "always",
    retry: false,
    mutationFn: ({ name, mine }: { name: string; mine: boolean }) =>
      api<ItemReaction[]>("hosted/inbox/issue/react", {
        ...request,
        id: comment,
        action: mine ? "remove" : "add",
        text: name,
      }),
    onSuccess: async (reactions) => {
      await client.cancelQueries({ queryKey: discussionKey });
      client.setQueryData<Discussion>(discussionKey, (current) =>
        !current
          ? current
          : comment
            ? { ...current, comments: current.comments.map((note) => (note.id === comment ? { ...note, reactions } : note)) }
            : { ...current, reactions },
      );
    },
    onError: () => void client.invalidateQueries({ queryKey: discussionKey }),
  });
  return (
    <ReactionBar
      values={values}
      faces={request.provider === "GitHub" ? githubEmoji : reactionEmoji}
      busy={post.isPending}
      error={post.error ? formatHostedError(request.provider, post.error) : undefined}
      onToggle={(name, mine) => post.mutate({ name, mine })}
    />
  );
}

function IssueOutline({ pane, count, body }: { pane: HTMLDivElement | null; count: string; body: string }) {
  const [sections, setSections] = useState<HTMLElement[]>([]);
  const [current, setCurrent] = useState(0);
  useLayoutEffect(() => {
    if (!pane) return;
    const elements = Array.from(
      pane.querySelectorAll<HTMLElement>(".issue-description .task-issue-markdown :is(h1,h2,h3,h4), .issue-comments"),
    );
    setSections(elements);
    const update = () => {
      const top = pane.getBoundingClientRect().top + 36;
      const atEnd = pane.scrollTop > 0 && pane.scrollHeight - pane.clientHeight - pane.scrollTop < 2;
      const index = elements.findIndex((el) => el.getBoundingClientRect().top > top);
      setCurrent(atEnd || index === -1 ? elements.length : index);
    };
    update();
    pane.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(pane);
    return () => {
      pane.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, [pane, body]);
  if (sections.length <= 1) return null;
  const labels = [msg("Description"), ...sections.slice(0, -1).map((el) => el.textContent), msg("Comments")];
  return (
    <section>
      <h3>{msg("On this page")}</h3>
      <nav className="issue-outline" aria-label={msg("On this page")}>
        {labels.map((label, index) => (
          <button
            key={index}
            type="button"
            aria-current={current === index ? "location" : undefined}
            onClick={() => {
              if (index === 0) pane?.scrollTo(0, 0);
              else sections[index - 1].scrollIntoView({ block: "start" });
            }}
          >
            <span className="line-clamp-2 [overflow-wrap:anywhere]">{label}</span>
            {index === sections.length && <span className="ml-auto tabular-nums">{count}</span>}
          </button>
        ))}
      </nav>
    </section>
  );
}

export function IssueDetail({
  item: seed,
  accountId,
  spaceId,
  workspace,
  onBack,
  expand,
}: {
  item: Task;
  accountId: string;
  spaceId: string;
  workspace: AttachedWorkspaceInfo | null;
  onBack?: () => void;
  expand?: () => void;
}) {
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const comments = useRef<HTMLElement>(null);
  const { provider, repo, number, projectId } = seed;
  const request = useMemo(
    () => ({ provider, account: { siteId: accountId }, name: repo!, offset: number, projectId, spaceId }),
    [provider, accountId, repo, number, projectId, spaceId],
  );
  const details = useQuery({
    queryKey: ["task-issue", request],
    queryFn: ({ signal }) => api<Task>("hosted/inbox/issue", request, signal),
    placeholderData: seed,
    refetchInterval: 60_000,
  });
  const discussionKey = useMemo(() => ["task-comments", request], [request]);
  const discussion = useQuery({
    queryKey: discussionKey,
    queryFn: ({ signal }) => api<Discussion>("hosted/inbox/issue/discussion", request, signal),
    refetchInterval: 60_000,
  });
  const media = useMemo(() => ({ accountId, spaceId, projectId, repo }), [accountId, spaceId, projectId, repo]);
  const loaded = details.data ?? seed;
  const item = {
    ...loaded,
    url: loaded.url || seed.url,
    participants: mergeParticipants(seed.participants, discussion.data?.participants),
  };
  const loadingBody = details.isPlaceholderData && !item.body;
  const rows = discussion.data?.comments ?? [];
  const count = discussion.data ? rows.length + (discussion.data.partial ? "+" : "") : "";
  useEscapeBack(onBack);
  function follow(url: string) {
    const issue = linkedIssue(item, url);
    if (!issue) return false;
    openIssue(issue, spaceId);
    return true;
  }
  return (
    <GitLabMedia value={media}>
      <section className="review-detail gl-detail issue-detail" data-provider={provider}>
        <header className="review-heading scrollbar-sleek">
          <div className={onBack ? "gl-breadcrumbs section-header" : "gl-breadcrumbs"}>
            {onBack && <ShellHistory />}
            {onBack && (
              <Button variant="ghost-muted" size="xs" onClick={onBack} aria-label={msg("Back")}>
                <ArrowLeft />
                <span className="gl-back-label">{msg("Back")}</span>
              </Button>
            )}
            <span className="gl-path">{repo}</span>
            <button
              type="button"
              className="text-primary hover:text-foreground"
              onClick={() => void browse(item.url).catch(reportError)}
              aria-label={msg("Open {{id}} in {{provider}}", { id: item.id, provider })}
            >
              {item.id}
            </button>
            <TaskCopyButton link text={item.url} />
            <div className="gl-review-actions">
              <RefreshButton
                size="icon-xs"
                variant="ghost-muted"
                aria-label={msg("Refresh")}
                pending={details.isFetching || discussion.isFetching}
                onRefresh={() => Promise.all([details.refetch(), discussion.refetch()])}
              />
              <IssueChat task={item} workspace={workspace} />
              {expand && (
                <TaskIconButton label={msg("Expand")} onClick={expand}>
                  <Maximize2 />
                </TaskIconButton>
              )}
            </div>
          </div>
          <div className="gl-review-heading">
            <h2>
              {item.title}
              <span className="pull-number"> {item.id}</span>
            </h2>
          </div>
          <div className="gl-byline">
            {item.state && <IssueState state={item.state} />}
            {item.author && <GitLabPerson user={item.author} item={item} showName />}
            {item.updated && (
              <Hint label={new Date(item.updated).toLocaleString("en")}>
                <time dateTime={item.updated}>
                  {msg("Updated")} {formatRelativeDate(item.updated, "en")}
                </time>
              </Hint>
            )}
            <button
              type="button"
              className="inline-flex items-center gap-1.5 hover:text-foreground"
              onClick={() => comments.current?.scrollIntoView({ block: "start" })}
            >
              <MessageSquare className="size-3.5" />
              {msg("Comments")} {count}
            </button>
          </div>
        </header>
        <div ref={setPane} className="review-scroll scrollbar-sleek">
          <ReviewLinks value={follow}>
            <div className="gl-overview">
              <div className="pull-timeline">
                <article className="pull-description issue-description">
                  {item.author && <GitLabPerson user={item.author} item={item} />}
                  <div>
                    {item.author && (
                      <header>
                        <strong>{item.author}</strong>
                        {item.created && (
                          <time dateTime={item.created}>
                            {msg("opened this issue")} {formatRelativeDate(item.created, "en")}
                          </time>
                        )}
                      </header>
                    )}
                    <div className="gl-description">
                      {details.error ? (
                        <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
                          {formatHostedError(provider, details.error)}
                          <Button variant="outline" size="xs" onClick={() => void details.refetch()}>
                            {msg("Retry")}
                          </Button>
                        </div>
                      ) : loadingBody ? (
                        <SkeletonRows rows={3} />
                      ) : item.body?.trim() ? (
                        <TaskMarkdown content={item.body} url={item.url} compactLinks />
                      ) : (
                        <i>{msg("No description provided.")}</i>
                      )}
                      {discussion.data && (
                        <IssueReactions request={request} discussionKey={discussionKey} values={discussion.data.reactions} />
                      )}
                    </div>
                  </div>
                </article>
                <section ref={comments} className="issue-comments" aria-label={msg("Comments")}>
                  {discussion.isPending && <SkeletonRows rows={2} icon detail />}
                  {discussion.error && (
                    <div role="alert" className="flex flex-wrap items-center gap-2 text-ui text-destructive">
                      {formatHostedError(provider, discussion.error)}
                      <Button size="xs" variant="outline" onClick={() => void discussion.refetch()}>
                        {msg("Retry")}
                      </Button>
                    </div>
                  )}
                  {discussion.data?.partial && (
                    <div className="review-more">
                      <span>{msg("Only the latest comments are shown.")}</span>
                      <Button size="xs" variant="outline" onClick={() => void browse(item.url).catch(reportError)}>
                        {msg("Open in browser")}
                      </Button>
                    </div>
                  )}
                  {discussion.data && !rows.length && (
                    <p className="issue-no-comments">{msg("No comments")}</p>
                  )}
                  {rows.map((note) => (
                    <article key={note.id} className="pull-description issue-comment" data-comment={note.id}>
                      {note.author && <GitLabPerson user={note.author} item={item} />}
                      <div>
                        <header>
                          <strong>{note.author || msg("Unknown")}</strong>
                          <Hint label={new Date(note.created).toLocaleString("en")}>
                            <time dateTime={note.created}>
                              {msg("commented")} {formatRelativeDate(note.created, "en")}
                            </time>
                          </Hint>
                        </header>
                        <div className="gl-description">
                          <TaskMarkdown content={note.body} url={item.url} compactLinks />
                          {note.reactions && (
                            <IssueReactions
                              request={request}
                              discussionKey={discussionKey}
                              values={note.reactions}
                              comment={note.id}
                            />
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                </section>
                <ReviewComment issue url={item.url} request={request} />
              </div>
              <aside className="gl-people-panel">
                <section data-people="assignee" data-empty={!item.assignees?.length || undefined}>
                  <h3>{msg("Assignees")}</h3>
                  {item.assignees?.length ? (
                    <div className="gl-people-full">
                      {item.assignees.map((login) => <GitLabPerson key={login} user={login} item={item} showName />)}
                    </div>
                  ) : (
                    <span className="text-ui text-muted-foreground">{msg("Unassigned")}</span>
                  )}
                </section>
                <section data-empty={!item.labels?.length || undefined}>
                  <h3>{msg("Labels")}</h3>
                  {item.labels?.length ? (
                    <GitLabLabels all labels={item.labels} colors={item.labelColors} />
                  ) : (
                    <span className="text-ui text-muted-foreground">{msg("None")}</span>
                  )}
                </section>
                <IssueOutline pane={pane} count={count} body={item.body} />
              </aside>
            </div>
          </ReviewLinks>
        </div>
      </section>
    </GitLabMedia>
  );
}
