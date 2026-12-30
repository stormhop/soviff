import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../shared/api/client";
import type { Entry } from "../ReviewInbox";
import { running, uniqueById, type HistoryPage, type Pipeline, type PipelineRequest } from "./pipelines";

const autoRefreshKey = "soviff.github.auto-refresh.v1";

type Submitted = { run: Pipeline; previous?: string; attempts: number };
const delays = [1200, 2500, 5000];

function historyKey(request: PipelineRequest) {
  return ["review-inbox", "pipelines", request];
}

export function syncVerifiedPipeline(
  client: QueryClient,
  request: PipelineRequest,
  detail: Pipeline,
  receivedAt: number,
) {
  const key = historyKey(request);
  function update(page: HistoryPage, updatedAt: number) {
    const row = page.pipelines.find((p) => p.id === detail.id && p.sha === detail.sha);
    if (!row || (row.status === detail.status && row.canRetry === detail.canRetry && row.canApprove === detail.canApprove)) return page;
    const listedAt = Date.parse(row.updatedAt ?? "");
    const verifiedAt = Date.parse(detail.updatedAt ?? "");
    const dated = Number.isFinite(listedAt) && Number.isFinite(verifiedAt) && listedAt !== verifiedAt;
    if (dated ? listedAt > verifiedAt : updatedAt > receivedAt) return page;
    return { ...page, pipelines: page.pipelines.map((p) => (p === row ? detail : p)) };
  }
  const first = client.getQueryState<HistoryPage>(key);
  if (first?.data?.pipelines.some((row) => row.id === detail.id)) {
    const next = update(first.data, first.dataUpdatedAt);
    if (next !== first.data) client.setQueryData(key, next);
    return;
  }
  const earlier = [...key, "earlier"];
  const rest = client.getQueryState<InfiniteData<HistoryPage>>(earlier);
  if (!rest?.data) return;
  const data = rest.data;
  const pages = data.pages.map((page) => update(page, rest.dataUpdatedAt));
  if (pages.some((page, i) => page !== data.pages[i])) client.setQueryData(earlier, { ...data, pages });
}

export function usePipelineHistory(request: PipelineRequest, enabled: boolean) {
  const client = useQueryClient();
  const github = request.provider === "GitHub";
  const [auto, setAuto] = useState(() => !github || localStorage.getItem(autoRefreshKey) === "on");
  const [submitted, setSubmitted] = useState<Submitted>();
  const load = (pipelinePage: number, signal: AbortSignal) =>
    api<HistoryPage>("hosted/inbox/pipelines", { ...request, pipelinePage }, signal);
  const key = historyKey(request);
  const latest = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => load(1, signal),
    enabled,
    retry: false,
    staleTime: 5000,
    refetchInterval: (q) =>
      !auto || !enabled || q.state.error ? false :
        q.state.data?.pipelines.some((p) => running(p.status) || p.needsApproval) ? 15_000 : 60_000,
  });
  const older = useInfiniteQuery({
    queryKey: [...key, "earlier"],
    queryFn: ({ pageParam, signal }) => load(pageParam, signal),
    initialPageParam: 2,
    getNextPageParam: (last, _, page) => (last.hasMore ? page + 1 : undefined),
    enabled: (q) => enabled && !!latest.data?.hasMore && !!q.state.data,
    retry: false,
    staleTime: Infinity,
  });
  const headId = latest.data?.pipelines[0]?.id;
  const previous = useRef(headId);
  useEffect(() => {
    if (headId && previous.current && headId !== previous.current && older.data && !older.isFetching)
      void older.refetch();
    previous.current = headId;
  }, [headId, older.data, older.isFetching, older.refetch]);
  const listed = useMemo(
    () =>
      uniqueById([
        ...(latest.data?.pipelines ?? []),
        ...(latest.data?.hasMore ? (older.data?.pages.flatMap((page) => page.pipelines) ?? []) : []),
      ]),
    [latest.data, older.data],
  );
  const matched = submitted && listed.find((p) => p.id === submitted.run.id);
  const waiting =
    submitted && (!matched || (matched.status === submitted.previous && submitted.attempts < delays.length));
  const rows =
    waiting && submitted
      ? matched
        ? listed.map((row) => (row === matched ? submitted.run : row))
        : [submitted.run, ...listed]
      : listed;
  const loading = latest.isFetching || older.isFetching;
  const error = latest.error ?? older.error;
  const historic = matched && !latest.data?.pipelines.includes(matched);
  const refresh = historic ? older.refetch : latest.refetch;
  useEffect(() => {
    if (!submitted || !enabled) return;
    if (!waiting) {
      setSubmitted(undefined);
      return;
    }
    if (loading || error || submitted.attempts >= delays.length) return;
    const timeout = setTimeout(() => {
      setSubmitted({ ...submitted, attempts: submitted.attempts + 1 });
      void refresh();
    }, delays[submitted.attempts]);
    return () => clearTimeout(timeout);
  }, [submitted, enabled, waiting, loading, error, refresh]);
  const first = rows[0];
  useEffect(() => {
    if (!first || !enabled || request.provider !== "GitLab") return;
    client.setQueriesData<Entry[]>(
      {
        predicate: ({ queryKey }) => {
          if (queryKey[0] !== "review-inbox" || queryKey[1] !== "queue") return false;
          const params = queryKey[2] as PipelineRequest;
          return params.provider === "GitLab" && params.account.siteId === request.account.siteId;
        },
      },
      (entries) =>
        entries?.map((row) =>
          row.repo === request.name && row.number === request.offset && (!row.pipelineId || row.pipelineId <= first.id)
            ? { ...row, checks: first.status, pipelineId: first.id }
            : row,
        ),
    );
  }, [client, enabled, first, request.provider, request.account.siteId, request.name, request.offset]);
  return {
    auto,
    setAuto: (next: boolean) => {
      localStorage.setItem(autoRefreshKey, next ? "on" : "off");
      setAuto(next);
    },
    latest,
    rows,
    loading,
    error,
    refetch: older.error ? older.refetch : latest.refetch,
    hasNextPage: latest.data?.hasMore && (!older.data || older.hasNextPage),
    fetchNextPage: older.fetchNextPage,
    waiting: waiting ? submitted?.run.id : undefined,
    exhausted: !!submitted && submitted.attempts >= delays.length && !loading,
    track: (run: Pipeline, previous?: string) => setSubmitted({ run, previous, attempts: 0 }),
  };
}
