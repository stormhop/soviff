import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MessageSquare, MessagesSquare } from "lucide-react";
import { msg, t } from "../../../shared/i18n/english";
import { Bone, Skeleton } from "../../../shared/ui/skeleton";
import { TaskResults, useListTransition } from "../TaskResults";
import { VirtualizedList, type ListHandle, type ListPosition } from "../../../shared/ui/virtualized-list";
import { formatRelativeDate } from "../jira/helpers";
import { cliAccount } from "../../../entities/space/model/spaces";
import { reportAccount, useConnections, type Service } from "../../../features/spaces/connections";
import { PaginationBar } from "../PaginationBar";
import { ReviewInbox, ReviewPanel, useReviewMedia, useReviewQueue, type Entry, type ReviewProps } from "../ReviewInbox";
import { GitLabLabels, GitLabPeople, GitLabPerson, MergeState, PipelineStatus } from "./GitLabBits";
import { GitLabMedia } from "./media";
import { HostedFilters } from "./GitLabFilters";
import {
  defaultMergeQuery,
  emptyFilters,
  forRole,
  matchesPage,
  roleAfterEdit,
  serverFilter,
  type MergeQuery,
} from "./filters";
import { mergeScope, mergeViewKey, type QueueState, type Selection } from "./merge-view";
import { reviewWords } from "./words";
import "./gitlab.css";

const layoutKey = "soviff.gitlab.mergeRequests.layout";
const keyOf = (item: Entry) => item.url;

type QueuePosition = ListPosition & { url: string };

function TableHeader() {
  return (
    <div className="gl-table-row gl-table-header scrollbar-sleek" role="row">
      {[msg("Status"), msg("Title"), msg("Assignee"), t("gitlab.reviewers", "Reviewers"), msg("Checks")].map((name) => (
        <span key={name} role="columnheader">{name}</span>
      ))}
    </div>
  );
}

function TableSkeleton({ label }: { label: string }) {
  return (
    <div className="gl-list">
      <div className="gl-table" role="table" aria-label={label} aria-busy="true">
        <TableHeader />
        <Skeleton className="gl-scroll">
          {[72, 54, 63, 48, 68, 57, 74, 51].map((width) => (
            <div className="gl-table-row" key={width}>
              <Bone className="h-5 w-18 rounded-full" />
              <span className="grid gap-2">
                <span style={{ width: width + "%" }}><Bone className="h-3.5" /></span>
                <Bone className="h-2.5 w-2/5 opacity-60" />
              </span>
              <Bone className="size-6 rounded-full" />
              <Bone className="size-6 rounded-full" />
              <span className="grid justify-items-end gap-2"><Bone className="h-3.5 w-14" /><Bone className="h-2.5 w-16 opacity-60" /></span>
            </div>
          ))}
        </Skeleton>
      </div>
    </div>
  );
}

function MergeTable({
  rows,
  words,
  onOpen,
  restore,
  table,
}: {
  words: ReturnType<typeof reviewWords>;
  rows: Entry[];
  onOpen: (selection: Selection) => void;
  restore: QueuePosition;
  table: Ref<ListHandle>;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [focusTarget, setFocusTarget] = useState<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (viewport) viewport.scrollTop = restore.scroll;
  }, [viewport, restore]);
  useLayoutEffect(() => {
    focusTarget?.focus({ preventScroll: true });
  }, [focusTarget]);
  return (
    <div className="gl-list">
      <div className="gl-table" role="table" aria-label={words.reviews}>
        <TableHeader />
        <div className="gl-scroll scrollbar-sleek" ref={setViewport}>
          <VirtualizedList
            ref={table}
            initialPosition={restore}
            rows={rows}
            scrollElement={viewport}
            getRowKey={keyOf}
            estimateRowHeightPx={68}
            activeRowKey={restore.url || undefined}
            revealOnce
            renderRow={(row) => (
              <div
                className="gl-table-row"
                role="row"
                data-mr={row.id}
                onClick={() => onOpen({ url: row.url, view: "overview" })}
              >
                <span role="cell">
                  <MergeState item={row} />
                </span>
                <div role="cell" className="min-w-0">
                  <button
                    type="button"
                    className="gl-table-title"
                    ref={row.url === restore.url ? setFocusTarget : undefined}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen({ url: row.url, view: "overview" });
                    }}
                  >
                    {row.title}
                  </button>
                  <div className="gl-subline">
                    <span className="gl-path">
                      {row.repo} {row.id}
                    </span>
                    {row.author && (
                      <>
                        <GitLabPerson user={row.author} item={row} />
                        <span className="truncate">@{row.author}</span>
                      </>
                    )}
                    <GitLabLabels labels={row.labels} colors={row.labelColors} />
                  </div>
                </div>
                <span role="cell">
                  <GitLabPeople item={row} users={row.assignees} />
                </span>
                <span role="cell">
                  <GitLabPeople item={row} users={row.reviewers} />
                </span>
                <div role="cell" className="gl-table-results">
                  <div className="flex items-center justify-end gap-2">
                    {row.notesCount != null && (
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare />
                        {row.notesCount}
                      </span>
                    )}
                    {!!row.openThreads && (
                      <span
                        className="inline-flex items-center gap-1 text-primary"
                        aria-label={msg("Open threads") + ": " + row.openThreads}
                      >
                        <MessagesSquare />
                        {row.openThreads}
                      </span>
                    )}
                    <button
                      type="button"
                      className="gl-quick-ci"
                      aria-label={words.runs + " · " + row.repo + " " + row.id}
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen({ url: row.url, view: "pipelines" });
                      }}
                    >
                      <PipelineStatus status={row.checks} compact />
                    </button>
                  </div>
                  <time dateTime={row.updated}>{formatRelativeDate(row.updated, "en")}</time>
                </div>
              </div>
            )}
          />
        </div>
      </div>
    </div>
  );
}

export function GitLabMergeRequests({
  projectId,
  projectIds,
  createProjects,
  refreshing,
  ...context
}: ReviewProps & {
  projectId: string;
  projectIds?: string[];
  createProjects: string[];
  refreshing: boolean;
}) {
  const [split, setSplit] = useState(() => localStorage.getItem(layoutKey) === "split");
  const client = useQueryClient();
  const { provider } = context;
  const media = useReviewMedia(context);
  const words = reviewWords(provider);
  const connection = useConnections().all.find((item) => item.service === provider && item.id === context.accountId);
  const scope = mergeScope(provider, context.spaceId, context.accountId, projectId);
  const [memory] = useState(() => client.getQueryData<QueueState>(mergeViewKey(scope)));
  const [options, setOptions] = useState(memory?.options ?? defaultMergeQuery);
  const explicitRole = useRef(memory?.explicitRole ?? false);
  const [text, search] = useState(memory?.query ?? "");
  const [query, setQuery] = useState(memory?.query ?? "");
  const origin = memory?.origin?.key === query ? memory.origin : undefined;
  const [page, paginate] = useState(memory?.page ?? 1);
  const [selection, select] = useState<Selection | null>(memory?.selection ?? null);
  const table = useRef<ListHandle>(null);
  const restore = useRef<QueuePosition>({
    scroll: memory?.scroll ?? 0,
    sizes: memory?.sizes,
    url: memory?.selection?.url ?? "",
  });
  useLayoutEffect(
    () => () => {
      client.setQueryData<QueueState>(mergeViewKey(scope), {
        options,
        explicitRole: explicitRole.current,
        query,
        page,
        selection,
        origin,
        ...(table.current?.snapshot() ?? { scroll: restore.current.scroll, sizes: restore.current.sizes }),
      });
    },
    [scope, client, options, query, page, selection, origin],
  );
  const { role, state, sort, filters } = options;
  const filter = serverFilter(state, filters, sort);
  const reviews = useReviewQueue(provider, context.spaceId, context.accountId, projectId, projectIds, query, role, page, filter);
  useEffect(() => {
    if (!reviews.isPending) reportAccount(provider as Service, context.accountId, reviews.error, reviews.error ? reviews.errorUpdatedAt : reviews.dataUpdatedAt);
  }, [reviews.isPending, reviews.error, reviews.errorUpdatedAt, reviews.dataUpdatedAt, provider, context.accountId]);
  const rows = useMemo(() => (reviews.data ?? []).filter((row) => matchesPage(row, filters)), [reviews.data, filters]);
  const current = useRef<Entry | undefined>(undefined);
  const match = selection && reviews.data?.find((row) => row.url === selection.url);
  const active = match || (current.current?.url === selection?.url ? current.current : undefined);
  useLayoutEffect(() => {
    current.current = active;
  }, [active]);
  const partial = !!filters.ci || filters.openThreads;
  const filtered = !!query || state !== "opened" || page > 1 || Object.values(filters).some(Boolean);
  const hasNext = (reviews.data?.length ?? 0) >= 30;
  const transition = useListTransition(JSON.stringify([scope, role, page, filter, query, projectIds]), reviews.isFetching);
  const pending = reviews.isPlaceholderData || query !== text.trim() || transition || refreshing;
  useEffect(() => {
    if (query === text.trim()) return;
    const timer = setTimeout(() => {
      setQuery(text.trim());
      paginate(1);
      restore.current = { scroll: 0, url: "" };
    }, 240);
    return () => clearTimeout(timer);
  }, [text, query]);
  useEffect(() => {
    if (selection && !active && !reviews.isFetching && reviews.isSuccess) select(null);
  }, [selection, active, reviews.isFetching, reviews.isSuccess]);
  function update(patch: Partial<MergeQuery>) {
    const next = { ...options, ...patch };
    if (patch.role) {
      explicitRole.current = true;
      next.filters = forRole(patch.role, next.filters);
    }
    if (patch.filters) next.role = roleAfterEdit(next.role, next.filters, explicitRole.current);
    setOptions(next);
    if (
      JSON.stringify(serverFilter(next.state, next.filters, next.sort)) !== JSON.stringify(filter) ||
      role !== next.role
    )
      paginate(1);
    restore.current = { scroll: 0, url: "" };
  }
  function clear() {
    search("");
    setQuery("");
    update({ filters: emptyFilters, state: "opened" });
    paginate(1);
  }
  if (active && selection) {
    return (
      <ReviewPanel
        {...context}
        key={active.url}
        item={active}
        initialView={selection.view}
        onBack={() => select(null)}
        rememberTab={(view) => select((prev) => (prev && prev.view !== view ? { ...prev, view } : prev))}
      />
    );
  }
  const splitOrEmpty = split || reviews.isError || (!reviews.isPending && !rows.length);
  const isComplete = !hasNext && page === 1 && !pending && !reviews.isError && !reviews.isPending;
  return (
    <GitLabMedia value={media}>
      <div className="gl-browser">
        <HostedFilters
          value={options}
          origin={origin}
          update={update}
          userScope={{
            provider,
            accountId: context.accountId,
            spaceId: context.spaceId,
            projectId: projectId || (projectIds?.length === 1 ? projectIds[0] : undefined),
            projectIds,
            login: connection && connection.id !== cliAccount ? connection.login : undefined,
          }}
          createProjects={createProjects}
          rows={reviews.data ?? []}
          text={text}
          search={search}
          count={isComplete ? rows.length : undefined}
          split={split}
          scope={scope}
          byProject={!!projectId || !!projectIds?.length}
          apply={({ options, text }) => {
            explicitRole.current = true;
            search(text);
            setQuery(text);
            setOptions(options);
            paginate(1);
            restore.current = { scroll: 0, url: "" };
          }}
          toggle={(next) => {
            setSplit(next);
            localStorage.setItem(layoutKey, next ? "split" : "list");
          }}
        />
        {partial && !isComplete && (
          <div className="gl-page-note">{msg("CI and discussion filters apply to this page.")}</div>
        )}
        <TaskResults busy={pending || reviews.isPending} stale={pending && !reviews.isPending}>
          {splitOrEmpty ? (
            <ReviewInbox
              key={JSON.stringify([role, query, page, filter, filters.ci, filters.openThreads])}
              {...context}
              query={reviews}
              only={filters.openThreads}
              ci={filters.ci}
              filtered={filtered}
              scope={role}
              clear={clear}
              broaden={() => update({ role: role === "author" ? "review" : "author" })}
            />
          ) : reviews.isPending ? (
            <TableSkeleton label={words.reviews} />
          ) : (
            <MergeTable
              words={words}
              key={JSON.stringify([role, query, page, filter])}
              table={table}
              rows={rows}
              onOpen={(next) => {
                restore.current = { ...(table.current?.snapshot() ?? restore.current), url: next.url };
                select(next);
              }}
              restore={restore.current}
            />
          )}
        </TaskResults>
        <PaginationBar
          page={page}
          hasNext={hasNext}
          disabled={pending || reviews.isPending}
          onPageChange={(next) => {
            restore.current = { scroll: 0, url: "" };
            paginate(next);
          }}
        />
      </div>
    </GitLabMedia>
  );
}
