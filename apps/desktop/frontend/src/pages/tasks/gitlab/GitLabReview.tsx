import { ShellHistory } from "../../../shared/ui/shell-history";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  FileDiff,
  GitCommitHorizontal,
  CircleCheck,
  Maximize2,
  MessageSquare,
  MessagesSquare,
  Minimize2,
} from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Bone, SkeletonRows } from "../../../shared/ui/skeleton";
import { RailPageViews } from "../../rail-page/RailPage";
import { browse } from "../data";
import { formatHostedError } from "../hosted-error";
import { formatRelativeDate } from "../jira/helpers";
import { isOpen, ReviewActivity } from "../review/ReviewActivity";
import { threadLocation } from "../thread-location";
import type { Detail, ReviewPanelProps } from "../ReviewInbox";
import { TaskCopyButton, TaskIconButton, TaskMarkdown } from "../TaskMarkdown";
import { openIssue } from "../issue/open-issue";
import { useEscapeBack } from "../use-escape-back";
import { linkedDiscussion, linkedIssue, ReviewLinks, type DiscussionTarget } from "../review/review-links";
import { Hint } from "../../../shared/ui/Hint";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { ReviewChanges, type CodeTarget } from "../review/ReviewChanges";
import { Commits } from "../review/ReviewCommits";
import { PullDescription, PullSummary } from "../review/PullConversation";
import { MergeAction, PullActions } from "../review/ReviewOperations";
import { refreshReview } from "../review/review-actions";
import { ReviewMenu } from "../review/ReviewMenu";
import "../review/review.css";
import { MergeBlock } from "./MergeBlock";
import { MergePeople } from "./MergePeople";
import { MergeReactions } from "./MergeReactions";
import { PipelineCard } from "./PipelineCard";
import { mergeBlock, useMergeCard } from "./merge-card";
import { GitLabPerson, MergeState, PipelineStatus } from "./GitLabBits";
import { GitLabApproval } from "./GitLabApproval";
import { GitLabPipelines } from "./GitLabPipelines";
import { mergeParticipants } from "./media";
import type { Selection } from "./merge-view";
import { usePipelineHistory } from "./use-pipeline-history";
import { reviewWords } from "./words";
import { ReviewAgent, type AgentMaterial } from "./ReviewAgent";

type Tab = Selection["view"];

export function GitLabReview({
  provider,
  item,
  accountId,
  spaceId,
  attached,
  openJira,
  expand,
  expanded,
  onBack,
  onOpenChat,
  eventURL,
  initialView,
  rememberTab,
  onRefresh,
  refreshing,
}: ReviewPanelProps) {
  const [tab, setTab] = useState<Tab>(initialView ?? "overview");
  function show(view: Tab) {
    setTab(view);
    rememberTab?.(view);
  }
  const [agent, ask] = useState<AgentMaterial>();
  const [target, setTarget] = useState<CodeTarget>();
  const [workflow, setWorkflow] = useState<{ run: number; job?: number }>();
  const [fullDiscussion, setFullDiscussion] = useState(false);
  const [reveal, jump] = useState<DiscussionTarget>();
  const opened = useRef("");
  const client = useQueryClient();
  const words = reviewWords(provider);
  const lab = provider === "GitLab";
  const { repo, number, projectId } = item;
  const request = useMemo(
    () => ({
      provider,
      account: { siteId: accountId },
      name: repo!,
      offset: number,
      projectId,
      spaceId: spaceId ?? "",
    }),
    [provider, accountId, repo, number, projectId, spaceId],
  );
  const query = useQuery({
    queryKey: ["review-inbox", "detail", request, fullDiscussion],
    queryFn: ({ signal }) => api<Detail>("hosted/inbox/detail", { ...request, fullDiscussion }, signal),
    initialData: () =>
      fullDiscussion ? client.getQueryData<Detail>(["review-inbox", "detail", request, false]) : undefined,
    initialDataUpdatedAt: 0,
    retry: false,
    refetchInterval: (q) => {
      if (q.state.error) return false;
      const data = q.state.data;
      if (fullDiscussion) return 60_000;
      if (data?.pull?.mergeState === "UNKNOWN") return 10_000;
      return data?.state === "merged" || data?.state === "closed" ? 90_000 : 30_000;
    },
  });
  const card = useMergeCard(request).data;
  const history = usePipelineHistory(request, tab === "pipelines" || tab === "commits" || (!lab && tab === "overview" && !!query.data));
  const first = history.rows[0];
  const review = query.data;
  const members = card?.members;
  const task = useMemo(
    () => ({
      ...item,
      ...review?.item,
      participants: mergeParticipants(mergeParticipants(item.participants, members), review?.item?.participants),
      projectId: item.projectId,
      url: item.url,
      title: review?.title || review?.item?.title || item.title,
      branch: review?.headRefName || review?.item?.branch || item.branch,
      headSha: review?.item?.headSha || review?.approval?.sha || item.headSha,
      state: review?.state || review?.item?.state || item.state,
    }),
    [item, review, members],
  );
  const pull = review?.pull;
  const workspace = attached(task);
  const jira = [task.branch, task.title, task.body]
    .join(" ")
    .match(/\b[A-Z][A-Z0-9_]+-\d+\b/i)?.[0]
    .toUpperCase();
  const threads = review?.comments ?? [];
  const openCount = threads.filter(isOpen).length;
  useEffect(() => {
    if (!review || !eventURL || opened.current === eventURL) return;
    opened.current = eventURL;
    jump(linkedDiscussion(threads, eventURL));
  }, [review, eventURL, threads]);
  function follow(url: string) {
    const discussion = linkedDiscussion(threads, url);
    if (discussion) {
      show("overview");
      jump(discussion);
      return true;
    }
    const issue = linkedIssue(task, url);
    if (!issue) return false;
    onOpenChat?.();
    openIssue(issue, request.spaceId);
    return true;
  }
  const fresh =
    first &&
    first.id >= (task.pipelineId ?? 0) &&
    (first.id !== task.pipelineId ||
      history.waiting === first.id ||
      history.latest.dataUpdatedAt >= query.dataUpdatedAt);
  const needsApproval = !lab && history.rows.some((run) => run.needsApproval && run.sha === task.headSha);
  const ci = needsApproval
    ? "approval"
    : lab && fresh
      ? first.status
      : task.checks || (lab ? review?.checks?.[0]?.status : "none");
  const pipelineId = lab && fresh ? first.id : task.pipelineId || (lab ? review?.checks?.[0]?.id : undefined);
  const pipelineCard = card?.pipeline && card.pipeline.id >= Number(pipelineId || 0) ? card.pipeline : undefined;
  const firstOpen = () => {
    const thread = threads.find(isOpen);
    if (thread) jump({ id: thread.id });
  };
  useEscapeBack(onBack);
  const byline = (
    <div className="gl-byline">
      {task.author && <GitLabPerson user={task.author} item={task} showName />}
      {lab ? (
        <>
          {task.branch && (
            <>
              <span>{msg("requested to merge")}</span>
              <code>{task.branch}</code>
              <TaskCopyButton text={task.branch} />
            </>
          )}
          {task.branch && task.targetBranch && (
            <>
              <span>{msg("into")}</span>
              <code>{task.targetBranch}</code>
            </>
          )}
          {task.created && <time dateTime={task.created}>{formatRelativeDate(task.created, "en")}</time>}
        </>
      ) : (
        task.branch && (
          <>
            {!!pull?.commits && task.state !== "closed" && (
              <span>
                {task.state === "merged"
                  ? msg("merged {{count}} commits", {
                      count: pull.commits,
                      defaultValue_one: "merged {{count}} commit",
                    })
                  : msg("wants to merge {{count}} commits", {
                      count: pull.commits,
                      defaultValue_one: "wants to merge {{count}} commit",
                    })}
              </span>
            )}
            {task.targetBranch && (
              <>
                <span>{msg("into")}</span>
                <code>{task.targetBranch}</code>
              </>
            )}
            <span>{msg("from")}</span>
            <code>
              {task.fork && pull?.owner && pull.owner + ":"}
              {task.branch}
            </code>
            <TaskCopyButton text={task.branch} />
          </>
        )
      )}
      {jira && openJira && (
        <Button variant="link" size="xs" onClick={() => openJira(jira)}>
          {jira}
        </Button>
      )}
    </div>
  );
  return (
    <section className="review-detail gl-detail" data-provider={provider} data-view={tab}>
      <header className={onRefresh ? "review-bar section-header" : "review-bar"}>
        {onRefresh && <ShellHistory />}
        {onBack && <TaskIconButton label={msg("Back to reviews")} onClick={onBack}><ArrowLeft /></TaskIconButton>}
        <div className="gl-review-heading">
          <MergeState item={task} compact={/^open(ed)?$/i.test(task.state) && !task.conflicts} />
          <Hint label={task.title}><h2>{task.title}</h2></Hint>
          <Hint label={task.repo + " " + task.id}>
            <button
              type="button"
              className="review-bar-id"
              onClick={() => void browse(task.url)}
              aria-label={msg("Open {{id}} in {{provider}}", { id: task.id, provider })}
            >
              {task.id}
            </button>
          </Hint>
        </div>
        <div className="gl-review-actions">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={msg("Chat")}
            onClick={() => ask({ label: words.review, context: task.body, prompt: words.agent })}
          >
            <MessageSquare />
            <span className="gl-agent-label">{msg("Chat")}</span>
          </Button>
          <ReviewMenu
            request={request}
            task={task}
            settings={lab ? review?.mergeSettings : undefined}
            refreshing={onRefresh ? !!refreshing : !!onOpenChat && query.isFetching}
            onRefresh={onRefresh ?? (onOpenChat && (() => void refreshReview(client, request)))}
          />
          {expand && (
            <TaskIconButton
              label={expanded ? msg("Back to reviews") : msg("Expand")}
              onClick={() => expand(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </TaskIconButton>
          )}
        </div>
      </header>
      <div className="review-tabs">
        <RailPageViews<Tab>
          label={msg("Review details")}
          value={tab}
          onValueChange={(next) => {
            if (next === "changes") setTarget(undefined);
            if (next === "pipelines") setWorkflow(undefined);
            show(next);
          }}
          items={[
            {
              value: "overview",
              label: (
                <span className="review-tab-name">
                  <MessagesSquare />
                  {lab ? msg("Overview") : msg("Conversation")}
                  <span className="review-count">{review ? pull?.conversationCount || threads.length : ""}</span>
                </span>
              ),
            },
            {
              value: "commits",
              label: (
                <span className="review-tab-name">
                  <GitCommitHorizontal />
                  {msg("Commits")}
                  {!lab && <span className="review-count">{pull?.commits}</span>}
                </span>
              ),
            },
            {
              value: "pipelines",
              label: (
                <span className="review-tab-name">
                  {ci ? <PipelineStatus compact status={ci} /> : <CircleCheck />}
                  {words.runs}
                  {!lab && <span className="review-count">{pull ? (pull.checks?.length ?? 0) : ""}</span>}
                </span>
              ),
            },
            {
              value: "changes",
              label: (
                <span className="review-tab-name">
                  <FileDiff />
                  {lab ? msg("Changes") : msg("Files changed")}
                  {!lab && <span className="review-count">{pull?.changedFiles}</span>}
                </span>
              ),
            },
          ]}
        />
        {pull && <DiffStat added={pull.additions} deleted={pull.deletions} />}
      </div>
      {tab === "commits" && <Commits request={request} task={task} runs={history.rows} ask={ask} />}
      {tab === "changes" && (
        <ReviewLinks value={follow}>
          <ReviewChanges
            task={task}
            request={request}
            target={target}
            settings={review?.mergeSettings}
            threads={threads}
            ask={ask}
          />
        </ReviewLinks>
      )}
      <div className="review-scroll scrollbar-sleek" hidden={tab !== "overview"}>
        <ReviewLinks value={follow}>
          <div className="gl-overview">
            <div className="min-w-0">
              {byline}
              {!lab && (
                <div>
                  {review ? (
                    <PullSummary
                      request={request}
                      task={task}
                      review={review}
                      runs={history.rows}
                      open={openCount}
                      error={history.error ? formatHostedError(request.provider, history.error) : undefined}
                      onThreads={firstOpen}
                      ask={ask}
                      onChecks={(run) => {
                        setWorkflow(run);
                        show("pipelines");
                      }}
                    />
                  ) : !query.error && <Bone className="loading-cue mb-4 h-40 w-full" />}
                </div>
              )}
              <div className={lab ? undefined : "pull-timeline"}>
                {!lab && (review || task.body) && <PullDescription task={task} request={request} pull={pull} />}
                {lab && task.body && (
                  <div className="gl-description">
                    <TaskMarkdown content={task.body} url={task.url} compactLinks />
                  </div>
                )}
                {card && <MergeReactions card={card} request={request} />}
                {lab && (
                  <section className="gl-summary">
                    {pipelineCard ? (
                      <PipelineCard
                        pipeline={pipelineCard}
                        status={fresh && first.id === pipelineCard.id ? first.status : undefined}
                        show={() => show("pipelines")}
                        ask={ask}
                      />
                    ) : (
                      <button className="gl-summary-row" onClick={() => show("pipelines")}>
                        {query.isPending && !ci ? (
                          <Bone className="loading-cue h-5 w-16" />
                        ) : (
                          <PipelineStatus status={ci} />
                        )}
                        <b>{pipelineId ? words.runNumber(String(pipelineId)) : words.runs}</b>
                        <span className="ml-auto text-primary">{words.showRuns}</span>
                      </button>
                    )}
                    {review && <GitLabApproval review={review} task={task} request={request} open={openCount} onThreads={firstOpen} />}
                    {card && (
                      <div className="gl-merge-widget">
                      {card && <MergeBlock card={card} task={task} />}
                      {card && card.merge.allowed && !card.merge.autoMerge && task.state.toLowerCase() === "opened" && (
                        <MergeAction
                          request={request}
                          task={task}
                          settings={review?.mergeSettings}
                          ready={mergeBlock(card.merge).state === "ready" && card.merge.status === "mergeable"}
                        />
                      )}
                      </div>
                    )}
                  </section>
                )}
                {pull?.truncated && (
                  <div className="review-more">
                    <span>{msg("This discussion is larger than the preview limit.")}</span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={query.isFetching}
                      onClick={() => {
                        if (fullDiscussion) void query.refetch();
                        else setFullDiscussion(true);
                      }}
                    >
                      {msg("Load full discussion")}
                    </Button>
                  </div>
                )}
                {query.error && (
                  <div role="alert" className="flex items-center gap-2 text-destructive">
                    <span>{formatHostedError(provider, query.error)}</span>
                    <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
                      {msg("Retry")}
                    </Button>
                  </div>
                )}
                {!query.error && !review && <SkeletonRows rows={5} detail icon />}
                {review && (
                  <ReviewActivity
                    task={task}
                    request={request}
                    comments={threads}
                    events={pull?.events}
                    reveal={reveal}
                    commits={() => show("commits")}
                    openCode={(thread) => {
                      const { line } = threadLocation(thread);
                      setTarget({ path: thread.path, line });
                      show("changes");
                    }}
                    ask={ask}
                  >
                    {pull && <PullActions request={request} task={task} pull={pull} />}
                  </ReviewActivity>
                )}
              </div>
            </div>
            <MergePeople item={task} detail={review} request={request} card={card} />
          </div>
        </ReviewLinks>
      </div>
      {(tab === "pipelines" || (lab && history.latest.data)) && (
        <GitLabPipelines
          active={tab === "pipelines"}
          history={history}
          request={request}
          item={task}
          ask={ask}
          checks={review?.checks ?? []}
          headRepo={pull?.headRepo}
          initialRun={workflow}
        />
      )}
      {agent && (
        <ReviewAgent
          task={task}
          material={agent}
          workspace={workspace}
          onOpen={onOpenChat}
          onClose={() => ask(undefined)}
        />
      )}
    </section>
  );
}
