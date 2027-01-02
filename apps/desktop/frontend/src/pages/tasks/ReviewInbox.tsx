import { SkeletonRows } from "../../shared/ui/skeleton";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { useQuery } from "@tanstack/react-query";
import { MessagesSquare } from "lucide-react";
import { spaceAccount, useSpaces } from "../../entities/space/model/spaces";
import type { Thread } from "./ReviewDiscussion";
import { msg } from "../../shared/i18n/english";
import { api } from "../../shared/api/client";
import type { Task } from "./data";
import { formatRelativeDate } from "./jira/helpers";
import { TaskEmpty } from "./TaskEmpty";
import { formatHostedError } from "./hosted-error";
import type { AttachedWorkspaceInfo } from "./use-task-workspaces";

import { GitLabPerson, MergeState, PipelineStatus } from "./gitlab/GitLabBits";
import { GitLabMedia } from "./gitlab/media";
import type { MergeSettings } from "./gitlab/MergeSettings";
import { GitLabReview } from "./gitlab/GitLabReview";
import type { MergeRequestFilter, PipelineFilter } from "./gitlab/filters";
import { matchesPage } from "./gitlab/filters";
import type { Selection } from "./gitlab/merge-view";
import type { PullInfo, CheckResult } from "./review/review-actions";
import "./reviews.css";

export type ReviewProps = {
  spaceId?: string;
  openJira?: (key: string) => void;
  provider: string;
  accountId: string;

  attached: (task: Task) => AttachedWorkspaceInfo | null;
};

export function useReviewMedia({ spaceId, accountId, provider }: ReviewProps) {
  const space = useSpaces().find((item) => item.id === spaceId);
  const jiraSiteId = provider === "GitLab" ? spaceAccount(space, "Jira") : undefined;
  return useMemo(() => ({ spaceId, accountId, jiraSiteId }), [spaceId, accountId, jiraSiteId]);
}

export type ReviewRequest = {
  provider: string;
  account: { siteId: string };
  name: string;
  offset: number;
  projectId?: string;
  spaceId?: string;
};
export type Detail = {
  mergeSettings?: MergeSettings;
  pull?: PullInfo;
  item?: Task;
  approval?: { sha: string; allowed: boolean; approved: boolean; reauthenticate: boolean; remaining?: number };
  approvedBy?: string[];
  state?: string;
  title?: string;
  headRefName: string;
  reviewers: string[];
  approvals: number;
  comments: Thread[] | null;
  checks: CheckResult[] | null;
};
export type Entry = Task & { openThreads?: number };
const reviewKey = (entry: Entry) => entry.url;
export function useReviewQueue(
  provider: string,
  spaceId: string | undefined,
  accountId: string,
  projectId: string,
  projectIds: string[] | undefined,
  search: string,
  scope: string,
  page: number,
  mergeRequestFilter: MergeRequestFilter,
) {
  const params = {
    provider,
    spaceId: spaceId ?? "",
    account: { siteId: accountId },
    projectId,
    projectIds,
    query: search,
    action: scope,
    offset: page,
    mergeRequestFilter,
  };
  return useQuery({
    queryKey: ["review-inbox", "queue", params],
    queryFn: ({ signal }) => api<Entry[]>("hosted/inbox", params, signal),
    retry: false,
    refetchInterval: 60_000,
    placeholderData: (previous, old) => {
      const last = old?.queryKey[2] as typeof params | undefined;
      return last?.provider === provider && last.spaceId === params.spaceId && last.account.siteId === accountId ? previous : undefined;
    },
  });
}

export function ReviewInbox({
  query,
  only,
  ci = "",
  filtered,
  scope,
  clear,
  broaden,
  ...props
}: ReviewProps & {
  query: ReturnType<typeof useReviewQueue>;
  only: boolean;
  ci?: PipelineFilter;
  filtered: boolean;
  scope: string;
  clear: () => void;
  broaden: () => void;
}) {
  const [expanded, expand] = useState(false);
  const [selected, select] = useState("");
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const keyboard = useRef(false);
  const lab = props.provider === "GitLab";
  const rows = useMemo(() => {
    const found = (query.data ?? []).filter(
      (x) => x.url === selected || matchesPage(x, { ci, openThreads: only }),
    );
    return found;
  }, [query.data, only, ci, selected]);
  const item = rows.find((x) => x.url === selected) ?? rows[0];
  useLayoutEffect(() => {
    if (item && !selected) select(item.url);
  }, [item, selected]);
  useLayoutEffect(() => {
    if (!keyboard.current) return;
    keyboard.current = false;
    viewport?.querySelector<HTMLButtonElement>(".review-row[aria-current=true]")?.focus();
  }, [viewport, item]);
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
    return <SkeletonRows rows={10} detail trailing className="flex-1 overflow-hidden px-(--rail-page-gutter) py-2" />;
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
    <div className="review-split" data-expanded={expanded}>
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
          estimateRowHeightPx={78}
          renderRow={(x) => (
            <button
              key={x.url}
              className="review-row review-queue-row"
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
                <MergeState item={x} compact />
                <span className="review-repo">{x.repo}</span>
                <span className="shrink-0 font-mono text-2xs">{x.id}</span>
                <time className="ml-auto shrink-0 text-2xs" dateTime={x.updated}>
                  {formatRelativeDate(x.updated, "en")}
                </time>
              </span>
              <strong className="line-clamp-2 text-ui leading-[17px] font-medium">
                {x.state === "Draft" && !/^draft:/i.test(x.title) ? msg("Draft") + " · " : ""}
                {x.title}
              </strong>
              <span className="flex items-center gap-2 text-2xs leading-4 text-muted-foreground">
                {x.author && <GitLabPerson user={x.author} item={x} />}
                <span className="flex-1 truncate">{x.participants?.[x.author ?? ""]?.name || x.author}</span>
                <PipelineStatus status={x.checks} compact />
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
      <ReviewPanel expanded={expanded} expand={expand} key={props.accountId + item.url} {...props} item={item} />
    </div>
  );
}

export type ReviewPanelProps = ReviewProps & {
  item: Entry;
  expanded?: boolean;
  expand?: (value: boolean) => void;
  onBack?: () => void;
  onOpenChat?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  eventURL?: string;
  initialView?: Selection["view"];
  rememberTab?: (tab: Selection["view"]) => void;
};

export function ReviewPanel(props: ReviewPanelProps) {
  const scope = useReviewMedia(props);
  const { projectId, repo } = props.item;
  const media = useMemo(() => ({ ...scope, projectId, repo }), [scope, projectId, repo]);
  return (
    <GitLabMedia value={media}>
      <GitLabReview {...props} />
    </GitLabMedia>
  );
}
