import { useListTransition } from "../TaskResults";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { RefreshButton } from "../../../shared/ui/refresh-icon";
import { SelectField } from "../../../shared/ui/select";
import { RailPageSearchInput } from "../../rail-page/RailPage";
import { TaskEmpty } from "../TaskEmpty";
import { jiraApi } from "./api";
import { loadJiraState, saveJiraState, withStatusTimes } from "./helpers";
import type { useIssueChats, JiraIssueTarget } from "./issue-data";
import { JiraBoard, type JiraIssueActions } from "./JiraBoard";
import { JiraBoardSkeleton, JiraProgress } from "./JiraLoading";
import type { JiraMove } from "./JiraMove";
import type { JiraBoardScope } from "./types";

const VISIBLE_FILTERS = 8;

export function JiraBoardView({ siteId, boardId, selected, move, chatsFor, actions, refreshing }: {
  refreshing?: boolean;
  siteId: string;
  boardId: number;
  selected: JiraIssueTarget | null;
  move: JiraMove;
  chatsFor: ReturnType<typeof useIssueChats>;
  actions: JiraIssueActions;
}) {
  const store = siteId + "." + boardId;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<string[]>(() => loadJiraState("filters", store, []));
  const [allFilters, setAllFilters] = useState(false);
  const [sprint, setSprint] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "f" || document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);
  const config = useQuery({
    queryKey: ["jira-board-config", siteId, boardId],
    staleTime: 300_000,
    retry: false,
    queryFn: ({ signal }) => jiraApi.boardConfig(siteId, boardId, signal),
  });
  const board = config.data;
  const sprints = useQuery({
    queryKey: ["jira-sprints", siteId, boardId],
    enabled: board?.type === "scrum",
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => jiraApi.sprints(siteId, boardId, signal),
  });
  const active = board?.quickFilters.filter((filter) => filters.includes(filter.id)) ?? [];
  const narrowed = active.length > 0 || !!query;
  const scope: JiraBoardScope | undefined = board && {
    board: boardId, sprint, type: board.type, subQuery: board.subQuery, columns: board.columns,
    filters: active.map((filter) => filter.jql), query,
    lanes: board.laneStrategy === "custom" ? board.lanes : [],
  };
  const issues = useQuery({
    queryKey: ["jira-board-issues", siteId, boardId, scope],
    enabled: !!scope,
    staleTime: 15_000,
    refetchInterval: 60_000,
    queryFn: ({ signal }) => jiraApi.boardIssues(siteId, scope!, signal),
    placeholderData: (previous, old) => (old?.queryKey[1] === siteId && old.queryKey[2] === boardId ? previous : undefined),
  });
  const totals = useQuery({
    queryKey: ["jira-board-totals", siteId, boardId, sprint, board?.columns],
    enabled: !!scope && narrowed,
    staleTime: 60_000,
    refetchInterval: 60_000,
    queryFn: ({ signal }) => jiraApi.boardTotals(siteId, scope!, signal),
  });
  const times = useQuery({
    queryKey: ["jira-board-times", siteId, boardId],
    staleTime: 300_000,
    refetchInterval: 300_000,
    queryFn: ({ signal }) => jiraApi.boardTimes(siteId, boardId, signal),
  });
  const pickFilters = (next: string[]) => {
    setFilters(next);
    saveJiraState("filters", store, next);
  };
  const shown = useMemo(() => {
    const list = board?.quickFilters ?? [];
    return allFilters ? list : list.filter((filter, index) => index < VISIBLE_FILTERS || filters.includes(filter.id));
  }, [board, allFilters, filters]);
  const hidden = (board?.quickFilters.length ?? 0) - shown.length;
  const data = issues.data;
  const transition = useListTransition(JSON.stringify([siteId, boardId, sprint, filters, query]), issues.isFetching);
  const busy = !!refreshing || config.isLoading || issues.isLoading || transition || issues.isPlaceholderData || search.trim() !== query;
  const stale = busy && !!data;
  const rows = useMemo(() => withStatusTimes(data?.issues ?? [], times.data), [data, times.data]);

  if (config.error)
    return <TaskEmpty kind="error" title={msg("Could not load the board")} description={config.error instanceof Error ? config.error.message : String(config.error)} action={msg("Retry")} onAction={() => void config.refetch()} />;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="jira-filters" data-rail-page-toolbar="">
        <RailPageSearchInput inputRef={input} value={search} onChange={setSearch} onClear={() => setSearch("")} placeholder={msg("Search issues or use jql:")} ariaLabel={msg("Search Jira issues")} />
        {board?.type === "scrum" && (
          <SelectField
            size="xs"
            className="max-w-50 shrink-0"
            aria-label={msg("Sprint")}
            value={String(sprint)}
            options={[{ value: "0", label: msg("Active sprints") }, ...(sprints.data ?? []).map((item) => ({ value: String(item.id), label: item.name }))]}
            onValueChange={(value) => setSprint(Number(value))}
          />
        )}
        {shown.map((filter) => {
          if (!/[\p{L}\p{N}]/u.test(filter.name)) return <span key={filter.id} className="jira-filter-divider" aria-hidden="true" />;
          const on = filters.includes(filter.id);
          return (
            <button key={filter.id} type="button" className="jira-filter" aria-pressed={on} onClick={() => pickFilters(on ? filters.filter((id) => id !== filter.id) : [...filters, filter.id])}>
              {filter.name}
            </button>
          );
        })}
        {hidden > 0 && <button type="button" className="jira-filter" onClick={() => setAllFilters(true)}>{msg("{{count}} more", { count: hidden })}</button>}
        {allFilters && (board?.quickFilters.length ?? 0) > VISIBLE_FILTERS && <button type="button" className="jira-filter" onClick={() => setAllFilters(false)}>{msg("Show fewer")}</button>}
        {narrowed && <Button variant="ghost-muted" size="xs" onClick={() => { pickFilters([]); setSearch(""); setQuery(""); }}>{msg("Reset")}</Button>}
      </div>
      {issues.error && (
        <div role="alert" className="flex items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-(--rail-page-gutter) py-2 text-ui text-destructive">
          <span className="min-w-0 flex-1">{issues.error instanceof Error ? issues.error.message : String(issues.error)}</span>
          <RefreshButton variant="outline" size="xs" onRefresh={() => issues.refetch()} pending={issues.isFetching}>{msg("Retry")}</RefreshButton>
        </div>
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" aria-busy={busy || undefined}>
        <JiraProgress active={busy} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-stale={stale || undefined} inert={stale}>
          {!data || !board ? (
            !issues.error && <JiraBoardSkeleton key="skeleton" names={board?.columns.map((column) => column.name)} />
          ) : narrowed && !data.issues.length ? (
            <TaskEmpty kind="search" title={msg("No Jira issues found")} description={msg("Try adjusting your search or filters.")} action={msg("Reset filters")} onAction={() => { pickFilters([]); setSearch(""); setQuery(""); }} />
          ) : (
            <JiraBoard issues={rows} columns={board.columns} config={board} totals={narrowed ? totals.data : undefined} laneByKey={data.laneByKey} selected={selected} movable={!stale} move={move} chatsFor={chatsFor} actions={actions} />
          )}
          {data && data.total > data.issues.length && (
            <p className="shrink-0 border-t border-border px-(--rail-page-gutter) py-1.5 text-xs text-muted-foreground">
              {msg("Showing {{shown}} of {{total}} issues. Use a filter to see the rest.", { shown: data.issues.length, total: data.total })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
