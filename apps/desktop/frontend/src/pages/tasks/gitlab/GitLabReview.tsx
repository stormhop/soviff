import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  FolderPlus,
  GitBranch,
  Maximize2,
  MessageSquare,
  MessagesSquare,
  Minimize2,
} from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg, t } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { SelectField } from "../../../shared/ui/select";
import { Bone, SkeletonRows } from "../../../shared/ui/skeleton";
import { RailPageViews } from "../../rail-page/RailPage";
import { browse, type Task } from "../data";
import { formatHostedError } from "../hosted-error";
import { ReviewComment } from "../ReviewComment";
import { ReviewDiscussion, threadLocation, type Thread } from "../ReviewDiscussion";
import type { Detail, ReviewPanelProps, ReviewRequest } from "../ReviewInbox";
import { TaskCopyButton, TaskIconButton, TaskMarkdown } from "../TaskMarkdown";
import { MergeBlock } from "./MergeBlock";
import { MergePeople } from "./MergePeople";
import { MergeReactions } from "./MergeReactions";
import { PipelineCard } from "./PipelineCard";
import { useMergeCard } from "./merge-card";
import { GitLabPerson, MergeState, PipelineStatus } from "./GitLabBits";
import { GitLabApproval } from "./GitLabApproval";
import { GitLabPipelines } from "./GitLabPipelines";
import { mergeParticipants } from "./media";
import type { Selection } from "./merge-view";
import { usePipelineHistory } from "./use-pipeline-history";
import { reviewWords } from "./words";
import { ReviewAgent, type AgentMaterial } from "./ReviewAgent";

type Activity = "all" | "open" | "resolved" | "comments";
type Tab = Selection["view"];

function isOpen(thread: Thread) {
  return !thread.individual && !thread.resolved;
}

function inActivity(thread: Thread, mode: Activity) {
  if (mode === "open") return isOpen(thread);
  if (mode === "resolved") return thread.resolved;
  if (mode === "comments") return thread.individual;
  return true;
}

function ReviewActivity({
  task,
  request,
  comments,
  openCode,
  start,
  ask,
}: {
  task: Task;
  request: ReviewRequest;
  comments: Thread[];
  openCode?: () => void;
  start: (task: Task) => void;
  ask: (material: AgentMaterial) => void;
}) {
  const [mode, setMode] = useState<Activity>("all");
  const [latest, reverse] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const ordered = latest ? [...comments].reverse() : comments;
  const visible = ordered.filter((thread) => inActivity(thread, mode));
  function next(direction: number) {
    const open = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-open-thread]:not([hidden])") ?? []);
    if (!open.length) return;
    const index = anchor.current ? open.indexOf(anchor.current) : -1;
    const target =
      open[index === -1 ? (direction > 0 ? 0 : open.length - 1) : (index + direction + open.length) % open.length];
    anchor.current?.removeAttribute("data-highlighted");
    target.dataset.highlighted = "true";
    target.scrollIntoView({ block: "center" });
    anchor.current = target;
  }
  return (
    <div className="gl-activity" ref={list}>
      <div className="gl-activity-bar">
        <h3>
          {msg("Activity")}
          <span className="review-count">{comments.length}</span>
        </h3>
        <SelectField
          size="xs"
          value={mode}
          aria-label={msg("Filter activity")}
          onValueChange={(v) => setMode(v as Activity)}
          options={[
            { value: "all", label: msg("All discussions") },
            { value: "open", label: msg("Unresolved threads") },
            { value: "resolved", label: msg("Resolved threads") },
            { value: "comments", label: msg("Comments only") },
          ]}
        />
        <TaskIconButton
          label={latest ? msg("Oldest first") : msg("Newest first")}
          pressed={latest}
          onClick={() => reverse(!latest)}
        >
          {latest ? <ArrowDown /> : <ArrowUp />}
        </TaskIconButton>
        {visible.some(isOpen) && (
          <span className="gl-open-threads">
            <MessagesSquare />
            {visible.filter(isOpen).length}
            <TaskIconButton label={msg("Previous open thread")} onClick={() => next(-1)}>
              <ArrowUp />
            </TaskIconButton>
            <TaskIconButton label={msg("Next open thread")} onClick={() => next(1)}>
              <ArrowDown />
            </TaskIconButton>
          </span>
        )}
      </div>
      {!visible.length && <p className="py-4 text-xs text-muted-foreground">{msg("No matching discussions")}</p>}
      {ordered.map((thread) => {
        const { line } = threadLocation(thread);
        const context = [thread.path && thread.path + (line ? ":" + Math.abs(line) : ""), thread.context, thread.text]
          .filter(Boolean)
          .join("\n\n");
        return (
          <ReviewDiscussion
            key={thread.id}
            thread={thread}
            item={task}
            owner={task.author}
            hidden={!inActivity(thread, mode)}
            request={request}
            url={task.url}
            openCode={openCode}
            agent={() =>
              ask({
                label: msg("Discussion"),
                context,
                prompt: msg("Review this discussion against the code and suggest a fix."),
              })
            }
            start={() => start({ ...task, body: [msg("Fix in workspace"), context, task.url].join("\n\n") })}
          />
        );
      })}
      <ReviewComment request={request} url={task.url} />
    </div>
  );
}

export function GitLabReview({
  provider,
  item,
  accountId,
  spaceId,
  attached,
  openWorkspace,
  start,
  openJira,
  expand,
  expanded,
  onBack,
  onOpenChat,
  initialView,
  rememberTab,
}: ReviewPanelProps) {
  const [tab, setTab] = useState<Tab>(initialView ?? "overview");
  function show(view: Tab) {
    setTab(view);
    rememberTab?.(view);
  }
  const [agent, ask] = useState<AgentMaterial>();
  const words = reviewWords(provider);
  const lab = provider === "GitLab";
  const request = {
    provider,
    account: { siteId: accountId },
    name: item.repo!,
    offset: item.number,
    projectId: item.projectId,
    spaceId: spaceId ?? "",
  };
  const query = useQuery({
    queryKey: ["review-inbox", "detail", request],
    queryFn: ({ signal }) => api<Detail>("hosted/inbox/detail", request, signal),
    retry: false,
  });
  const card = useMergeCard(request).data;
  const history = usePipelineHistory(request, tab === "pipelines");
  const first = history.rows[0];
  const review = query.data;
  const task = {
    ...item,
    ...review?.item,
    participants: mergeParticipants(item.participants, review?.item?.participants),
    projectId: item.projectId,
    url: item.url,
    title: review?.title || item.title,
    branch: review?.headRefName || item.branch,
    state: review?.state || item.state,
  };
  const workspace = attached(task);
  const workspaceLabel = workspace
    ? msg("Open workspace")
    : task.projectId
      ? msg("Start workspace")
      : msg("Add project");
  const jira = [task.branch, task.title, task.body]
    .join(" ")
    .match(/\b[A-Z][A-Z0-9_]+-\d+\b/i)?.[0]
    .toUpperCase();
  const threads = review?.comments ?? [];
  const openCount = threads.filter(isOpen).length;
  const fresh =
    first &&
    first.id >= (task.pipelineId ?? 0) &&
    (first.id !== task.pipelineId ||
      history.waiting === first.id ||
      history.latest.dataUpdatedAt >= query.dataUpdatedAt);
  const ci = lab && fresh ? first.status : task.checks || (lab ? review?.checks?.[0]?.status : undefined);
  const pipelineId = lab && fresh ? first.id : task.pipelineId || (lab ? review?.checks?.[0]?.id : undefined);
  const pipelineCard = card?.pipeline && card.pipeline.id >= Number(pipelineId || 0) ? card.pipeline : undefined;
  useEffect(() => {
    if (!onBack) return;
    function close(e: KeyboardEvent) {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')
      )
        return;
      if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable=true], .task-agent-panel"))
        return;
      onBack?.();
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onBack]);
  return (
    <section className="review-detail gl-detail">
      <header className="review-heading scrollbar-sleek">
        <div className="gl-breadcrumbs">
          {onBack && (
            <Button
              variant="ghost-muted"
              size="xs"
              className="-ml-2"
              onClick={onBack}
              aria-label={msg("Back to reviews")}
            >
              <ArrowLeft />
              <span className="gl-back-label">{words.reviews}</span>
            </Button>
          )}
          <span className="gl-path">{task.repo}</span>
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => void browse(task.url)}
            aria-label={msg("Open {{id}} in {{provider}}", { id: task.id, provider })}
          >
            {task.id}
          </button>
          <TaskCopyButton link text={task.url} />
          <div className="gl-review-actions">
            <Button
              size="xs"
              variant="outline"
              aria-label={msg("Ask agent")}
              onClick={() =>
                ask({
                  label: words.review,
                  context: task.body,
                  prompt: words.agent,
                })
              }
            >
              <MessageSquare />
              <span className="gl-agent-label">{msg("Chat")}</span>
            </Button>
            <Hint
              label={workspace ? msg("Open changes in {{workspace}}", { workspace: workspace.label }) : workspaceLabel}
            >
              <Button
                size="xs"
                variant="outline"
                aria-label={workspaceLabel}
                disabled={query.isPending}
                onClick={() => (workspace ? openWorkspace(workspace.id, task) : start(task))}
              >
                {task.projectId || workspace ? <GitBranch /> : <FolderPlus />}
                <span className="review-workspace-label">{workspaceLabel}</span>
              </Button>
            </Hint>
            {expand && (
              <TaskIconButton
                label={expanded ? msg("Back to reviews") : msg("Expand")}
                onClick={() => expand(!expanded)}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </TaskIconButton>
            )}
          </div>
        </div>
        <div className="gl-review-heading">
          <MergeState item={task} />
          <h2>{task.title}</h2>
        </div>
        <div className="gl-byline">
          {task.author && <GitLabPerson user={task.author} item={task} showName />}
          {task.branch && <code>{task.branch}</code>}
          {task.targetBranch && (
            <>
              <ArrowRight />
              <code>{task.targetBranch}</code>
            </>
          )}
          {jira && openJira && (
            <Button variant="link" size="xs" onClick={() => openJira(jira)}>
              {jira}
            </Button>
          )}
        </div>
      </header>
      <div className="review-tabs">
        <RailPageViews<Tab>
          label={msg("Review details")}
          value={tab}
          onValueChange={show}
          items={[
            { value: "overview", label: msg("Overview") },
            {
              value: "pipelines",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  {words.runs}
                  <PipelineStatus compact status={ci} />
                </span>
              ),
            },
          ]}
        />
      </div>
      <div className="review-scroll scrollbar-sleek" hidden={tab !== "overview"}>
        <div className="gl-overview">
          <div className="min-w-0">
            {task.body && (
              <div className="gl-description">
                <TaskMarkdown content={task.body} url={task.url} compactLinks />
              </div>
            )}
            {card && <MergeReactions card={card} request={request} />}
            <section className="gl-summary">
              {pipelineCard ? (
                <PipelineCard
                  pipeline={pipelineCard}
                  status={fresh && first.id === pipelineCard.id ? first.status : undefined}
                  show={() => show("pipelines")}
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
              {review && <GitLabApproval review={review} task={task} request={request} open={openCount} />}
              {card && <MergeBlock card={card} task={task} />}
            </section>
            {query.error ? (
              <div role="alert" className="flex items-center gap-2 text-destructive">
                <span>{formatHostedError(provider, query.error)}</span>
                <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
                  {msg("Retry")}
                </Button>
              </div>
            ) : !review ? (
              <SkeletonRows rows={5} detail icon />
            ) : (
              <ReviewActivity
                task={task}
                request={request}
                comments={threads}
                openCode={workspace ? () => openWorkspace(workspace.id, task) : undefined}
                start={workspace ? () => openWorkspace(workspace.id, task) : start}
                ask={ask}
              />
            )}
          </div>
          <MergePeople item={task} detail={review} request={request} card={card} />
        </div>
      </div>
      {(tab === "pipelines" || history.latest.data) && (
        <GitLabPipelines active={tab === "pipelines"} history={history} request={request} item={task} ask={ask} checks={review?.checks ?? []} />
      )}
      {agent && (
        <ReviewAgent
          task={task}
          material={agent}
          workspace={workspace}
          start={start}
          onOpen={onOpenChat}
          onClose={() => ask(undefined)}
        />
      )}
    </section>
  );
}
