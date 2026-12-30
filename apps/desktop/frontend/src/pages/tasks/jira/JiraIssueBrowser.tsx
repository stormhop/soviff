import { useListTransition } from "../TaskResults";
import { Input } from "../../../shared/ui/input";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Bookmark, Check, Columns3, Loader2, Star, Trash2, X } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { RefreshButton } from "../../../shared/ui/refresh-icon";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { SelectField } from "../../../shared/ui/select";
import { Switch } from "../../../shared/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../shared/ui/tooltip";
import { useTaskWorkspaces } from "../use-task-workspaces";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { jiraApi } from "./api";
import {
  findIssueWorkspaces,
  groupIssuesForBoard,
  JIRA_LIST_COLUMNS,
  issueMatchesWorkspace,
  jiraIssueKind,
  jiraListGridStyle,
  nestJiraIssues,
  type JiraIssueNode,
  loadJiraListColumnIds,
  loadSavedJiraPresets,
  saveJiraListColumnIds,
  saveSavedJiraPresets,
  sortJiraIssues,
  type JiraListColumnId,
  type JiraSavedPreset,
} from "./helpers";
import {
  RailPageBody,
  RailPageFilterButton,
  RailPageScroll,
  RailPageSearchInput,
  RailPageToolbar,
} from "../../rail-page/RailPage";
import { JiraIssueList, JiraIssueSortHeader, JiraSortMenu } from "./JiraIssueList";
import { BusyIcon, JiraBoardSkeleton, JiraProgress } from "./JiraLoading";
import { TaskEmpty } from "../TaskEmpty";
import { errorText, type JiraIssueTarget, type useIssueChats } from "./issue-data";
import { JiraBoard, type JiraIssueActions } from "./JiraBoard";
import type { JiraMove } from "./JiraMove";
import type { JiraIssue, JiraIssueFilter, JiraSortColumn, JiraSortDirection } from "./types";

type JiraTabFilter = JiraIssueFilter | "has-workspace";

const JIRA_TABS: readonly { id: JiraTabFilter; label: string }[] = [
  { id: "assigned", label: "Assigned" },
  { id: "reported", label: "Created by me" },
  { id: "all", label: "All open" },
  { id: "done", label: "Done" },
  { id: "has-workspace", label: "Has workspace" },
];

const SUBTASK_PARENTS = 100;
const SUBTASK_PAGES = 5;

async function loadSubtasks(siteId: string, parents: string[], signal: AbortSignal) {
  const found: JiraIssue[] = [];
  for (let start = 0; start < parents.length; start += SUBTASK_PARENTS) {
    const query = `jql: parent in (${parents.slice(start, start + SUBTASK_PARENTS).join(", ")}) ORDER BY created ASC`;
    let cursors: Record<string, string> = {};
    for (let page = 0; page < SUBTASK_PAGES; page++) {
      const result = await jiraApi.listIssues({ cursors, siteId, filter: "all", query }, signal);
      if (Array.isArray(result)) {
        found.push(...result);
        break;
      }
      found.push(...result.issues);
      cursors = result.next;
      if (!Object.keys(cursors).length) break;
    }
  }
  return found;
}

interface JiraTasksViewProps {
  headerScope?: React.ReactNode;
  activeSite?: string;
}

export function JiraIssueBrowser({ siteId, projectKey, view, selected, move, chatsFor, actions, refreshing }: {
  refreshing?: boolean;
  siteId: string;
  projectKey: string;
  view: "list" | "board";
  selected: JiraIssueTarget | null;
  move: JiraMove;
  chatsFor: ReturnType<typeof useIssueChats>;
  actions: JiraIssueActions;
}) {
  const workspaces = useTaskWorkspaces();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<JiraTabFilter>(view === "board" ? "all" : "assigned");
  const [favouriteFilterId, setFavouriteFilterId] = useState<string>("");
  const [savedPresets, setSavedPresets] = useState<JiraSavedPreset[]>(() => loadSavedJiraPresets(siteId));
  const [presetName, setPresetName] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [currentSprint, setCurrentSprint] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<Set<JiraListColumnId>>(() => loadJiraListColumnIds());
  const [sortColumn, setSortColumn] = useState<JiraSortColumn>("updated");
  const [sortDirection, setSortDirection] = useState<JiraSortDirection>("desc");
  const [issueViewport, setIssueViewport] = useState<HTMLDivElement | null>(null);
  const [favouritesOpen, setFavouritesOpen] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        if (
          !searchInputRef.current ||
          document.querySelector('[role="dialog"]')
        )
          return;
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const favouriteFiltersQuery = useQuery({
    queryKey: ["jira-favourite-filters", siteId],
    staleTime: 120_000,
    queryFn: ({ signal }) => jiraApi.listFavouriteFilters(siteId || undefined, signal),
  });

  const favouriteFilters = favouriteFiltersQuery.data ?? [];
  const activeFavouriteFilter = favouriteFilters.find((f) => f.id === favouriteFilterId);

  const apiFilter: JiraIssueFilter = tab === "has-workspace" ? "all" : tab;

  const issueKey = [
      "jira-issues",
      siteId,
      projectKey,
      apiFilter,
      favouriteFilterId,
      debouncedQuery,
      selectedStatuses.join(","),
      currentSprint,
    ];
  const issuesQuery = useInfiniteQuery({
    queryKey: issueKey,
    staleTime: 15_000,
    initialPageParam: {} as Record<string, string>,
    queryFn: ({ signal, pageParam }) =>
      jiraApi.listIssues(
        {
          cursors: pageParam,
          siteId: siteId || undefined,
          projectKey: projectKey || undefined,
          filter: apiFilter,
          filterId: favouriteFilterId || undefined,
          query: debouncedQuery || undefined,
          statuses: selectedStatuses.length > 0 ? selectedStatuses : undefined,
          currentSprint,
        },
        signal,
      ),
    getNextPageParam: (last) =>
      !Array.isArray(last) && Object.keys(last.next).length ? last.next : undefined,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === siteId && previousQuery.queryKey[2] === projectKey ? previous : undefined,
  });

  const loadedIssues = useMemo(() => {
    const rows = issuesQuery.data?.pages.flatMap((page) => (Array.isArray(page) ? page : page.issues)) ?? [];
    return Array.from(
      new Map(rows.map((issue) => [JSON.stringify([issue.siteId, issue.key]), issue])).values(),
    );
  }, [issuesQuery.data]);

  const statusOrderQuery = useQuery({
    queryKey: ["jira-status-order", siteId, projectKey],
    enabled: Boolean(projectKey),
    staleTime: 300_000,
    queryFn: ({ signal }) => jiraApi.getProjectStatusOrder(projectKey, siteId || undefined, signal),
  });

  const issues = useMemo(() => {
    const raw = loadedIssues;
    const filtered =
      tab === "has-workspace" ? raw.filter((issue) => issueMatchesWorkspace(issue, workspaces)) : raw;
    return sortJiraIssues(filtered, sortColumn, sortDirection);
  }, [loadedIssues, tab, workspaces, sortColumn, sortDirection]);

  const parents = useMemo(
    () => loadedIssues.filter((issue) => !issue.issueType.subtask && jiraIssueKind(issue.issueType.name) !== "epic").map((issue) => issue.key).sort(),
    [loadedIssues],
  );
  const narrowed = !!favouriteFilterId || !!debouncedQuery || selectedStatuses.length > 0 || currentSprint || tab === "has-workspace";
  const subtasksQuery = useQuery<JiraIssue[]>({
    queryKey: ["jira-subtasks", siteId, projectKey, parents],
    enabled: view === "list" && !narrowed && !!siteId && parents.length > 0 && !issuesQuery.isPlaceholderData,
    staleTime: 15_000,
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === siteId && previousQuery.queryKey[2] === projectKey ? previous : undefined,
    queryFn: ({ signal }) => loadSubtasks(siteId, parents, signal),
  });
  const subtasks = useMemo(
    () => (narrowed ? [] : sortJiraIssues(subtasksQuery.data ?? [], sortColumn, sortDirection)),
    [narrowed, subtasksQuery.data, sortColumn, sortDirection],
  );
  const tree = useMemo(() => nestJiraIssues(issues, subtasks), [issues, subtasks]);
  const keyIndent = useMemo(() => {
    const depth = (nodes: JiraIssueNode[]): number => Math.max(0, ...nodes.map((node) => (node.children.length ? 1 + depth(node.children) : 0)));
    const levels = depth(tree);
    return levels ? 22 + levels * 14 : 0;
  }, [tree]);

  const visibleColumnDefs = useMemo(
    () => JIRA_LIST_COLUMNS.filter((c) => visibleColumns.has(c.id)),
    [visibleColumns],
  );

  const availableStatuses = useMemo(() => {
    const names = new Set<string>();
    for (const issue of loadedIssues) {
      if (issue.status.name) names.add(issue.status.name);
    }
    for (const s of selectedStatuses) names.add(s);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [loadedIssues, selectedStatuses]);

  const columns = useMemo(() => groupIssuesForBoard(issues, statusOrderQuery.data), [issues, statusOrderQuery.data]);
  const refresh = () => Promise.all([issuesQuery.refetch(), ...(subtasksQuery.isEnabled ? [subtasksQuery.refetch()] : []), ...(statusOrderQuery.isEnabled ? [statusOrderQuery.refetch()] : [])]);

  function handleToggleColumn(id: JiraListColumnId) {
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      saveJiraListColumnIds(next);
      return next;
    });
  }

  function handleToggleSort(column: JiraSortColumn) {
    if (sortColumn === column) {
      setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortColumn(column);
      setSortDirection(column === "updated" ? "desc" : "asc");
    }
  }

  function handleSavePreset(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    const nextPreset: JiraSavedPreset = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed,
      projectKey,
      filter: tab,
      statuses: selectedStatuses,
      currentSprint,
      query: searchInput.trim(),
      favouriteFilterId,
    };
    const next = [nextPreset, ...savedPresets];
    setSavedPresets(next);
    saveSavedJiraPresets(next, siteId);
    setPresetName("");
  }

  function handleApplyPreset(preset: JiraSavedPreset) {
    const validTab: JiraTabFilter = JIRA_TABS.some((t) => t.id === preset.filter)
      ? (preset.filter as JiraTabFilter)
      : "assigned";
    setTab(validTab);
    setSelectedStatuses(preset.statuses ?? []);
    setCurrentSprint(Boolean(preset.currentSprint));
    setSearchInput(preset.query ?? "");
    setFavouriteFilterId(preset.favouriteFilterId ?? "");
    setSavedOpen(false);
  }

  function handleDeletePreset(id: string) {
    const next = savedPresets.filter((p) => p.id !== id);
    setSavedPresets(next);
    saveSavedJiraPresets(next, siteId);
  }

  const hasActiveFilters =
    Boolean(searchInput) ||
    selectedStatuses.length > 0 ||
    currentSprint ||
    Boolean(favouriteFilterId) ||
    tab !== "all";

  const transition = useListTransition(JSON.stringify(issueKey), issuesQuery.isFetching && !issuesQuery.isFetchingNextPage);
  const busy = !!refreshing || issuesQuery.isLoading || issuesQuery.isPlaceholderData || transition || searchInput.trim() !== debouncedQuery;
  const stale = busy && !!issuesQuery.data;
  const activeView: JiraTabFilter | null = favouriteFilterId ? null : tab;

  return (
        <>
          <RailPageToolbar
            start={
              <RailPageSearchInput
                inputRef={searchInputRef}
                value={searchInput}
                onChange={setSearchInput}
                onClear={() => setSearchInput("")}
                placeholder={
                  tab === "has-workspace" ? msg("Search linked issues") : msg("Search issues or use jql:")
                }
                ariaLabel={msg("Search Jira issues")}
              />
            }
            end={
              <>
                <SelectField
                  size="xs"
                  aria-label={msg("Jira issue views")}
                  value={activeView ?? ""}
                  placeholder={msg("Jira issue views")}
                  options={JIRA_TABS.map((item) => ({
                    value: item.id,
                    label: msg(item.label),
                  }))}
                  onValueChange={(next) => {
                    if (next === "has-workspace") {
                      setCurrentSprint(false);
                      setSelectedStatuses([]);
                    }
                    setTab(next as JiraTabFilter);
                    setFavouriteFilterId("");
                  }}
                />
                <label className="jira-sprint flex cursor-pointer items-center gap-2 text-xs text-foreground select-none">
                  <Switch
                    checked={currentSprint}
                    disabled={tab === "has-workspace"}
                    onCheckedChange={setCurrentSprint}
                    aria-label={msg("Current sprint")}
                  />
                  <span>{msg("Current sprint")}</span>
                </label>
                <Popover open={favouritesOpen} onOpenChange={setFavouritesOpen}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <PopoverTrigger asChild>
                        <Button
                          variant={favouriteFilterId ? "secondary" : "ghost-muted"}
                          size="toolbar"
                          aria-label={
                            activeFavouriteFilter ? activeFavouriteFilter.name : msg("Jira favourites")
                          }
                          className="max-w-44"
                        >
                          <Star
                            className={cn(
                              "size-3.5 shrink-0",
                              favouriteFilterId && "fill-current text-status-warning-text",
                            )}
                          />
                          {activeFavouriteFilter && <span className="truncate @max-[54rem]/rail-page:hidden">{activeFavouriteFilter.name}</span>}
                        </Button>
                      </PopoverTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {activeFavouriteFilter ? activeFavouriteFilter.name : msg("Jira favourites")}
                    </TooltipContent>
                  </Tooltip>
                  <PopoverContent align="end" className="w-[240px] p-1">
                    {favouriteFilterId ? (
                      <button
                        type="button"
                        onClick={() => {
                          setFavouriteFilterId("");
                          setFavouritesOpen(false);
                        }}
                        className="mb-1 flex w-full items-center gap-1.5 rounded-sm px-2 py-1 text-left text-2xs text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <X className="size-3" />
                        {msg("Clear filter")}
                      </button>
                    ) : null}
                    {favouriteFiltersQuery.isLoading ? (
                      <div className="loading-cue flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
                        <Loader2 className="size-3.5 animate-spin" />
                        {msg("Loading…")}
                      </div>
                    ) : favouriteFilters.length === 0 ? (
                      <p className="px-2 py-2 text-xs text-muted-foreground">
                        {msg("No favourite filters")}
                      </p>
                    ) : (
                      favouriteFilters.map((flt) => {
                        const active = favouriteFilterId === flt.id;
                        return (
                          <button
                            key={flt.id}
                            type="button"
                            onClick={() => {
                              setFavouriteFilterId(active ? "" : flt.id);
                              setFavouritesOpen(false);
                            }}
                            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
                          >
                            <Check
                              className={cn("size-3.5 shrink-0", active ? "opacity-100" : "opacity-0")}
                            />
                            <span className="truncate">{flt.name}</span>
                          </button>
                        );
                      })
                    )}
                  </PopoverContent>
                </Popover>

                <Popover open={savedOpen} onOpenChange={setSavedOpen}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <PopoverTrigger asChild>
                        <Button
                          variant="ghost-muted"
                          size="toolbar"
                          aria-label={
                            savedPresets.length > 0
                              ? `${msg("Saved filters")} (${savedPresets.length})`
                              : msg("Saved filters")
                          }
                        >
                          <Bookmark className="size-3.5 shrink-0" />
                          {savedPresets.length > 0 ? (
                            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-muted px-1 text-3xs font-semibold tabular-nums text-foreground">
                              {savedPresets.length}
                            </span>
                          ) : null}
                        </Button>
                      </PopoverTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {msg("Saved filters")}
                    </TooltipContent>
                  </Tooltip>
                  <PopoverContent align="end" className="w-[260px] p-2">
                    <form onSubmit={handleSavePreset} className="mb-2 flex items-center gap-1.5">
                      <Input
                        density="compact"
                        value={presetName}
                        onChange={(e) => setPresetName(e.target.value)}
                        placeholder={msg("Filter name…")}
                        aria-label={msg("Filter name…")}
                        className="flex-1"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="secondary"
                        disabled={!presetName.trim()}
                        className="h-7 shrink-0 px-2 text-xs"
                      >
                        {msg("Save")}
                      </Button>
                    </form>
                    {savedPresets.length === 0 ? (
                      <p className="px-1 py-1.5 text-xs text-muted-foreground">{msg("No saved filters")}</p>
                    ) : (
                      <div className="scrollbar-sleek max-h-[220px] space-y-0.5 overflow-y-auto pr-4">
                        {savedPresets.map((preset) => (
                          <div
                            key={preset.id}
                            className="group flex items-center justify-between gap-1 rounded-sm hover:bg-accent"
                          >
                            <button
                              type="button"
                              onClick={() => handleApplyPreset(preset)}
                              className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-xs"
                            >
                              {preset.name}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePreset(preset.id)}
                              aria-label={msg("Delete")}
                              className="mr-1 rounded p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </PopoverContent>
                </Popover>

                {tab !== "has-workspace" ? (
                  <Popover>
                    <PopoverTrigger asChild>
                      <RailPageFilterButton activeCount={selectedStatuses.length} />
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-[220px] p-1">
                      <div className="px-2 py-1 text-3xs font-semibold tracking-[0.05em] text-muted-foreground uppercase">
                        {msg("Status")}
                      </div>
                      {selectedStatuses.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setSelectedStatuses([])}
                          className="mb-1 w-full rounded-sm px-2 py-1 text-left text-2xs text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {msg("Clear status filter")}
                        </button>
                      ) : null}
                      {availableStatuses.length === 0 ? (
                        <p className="px-2 py-1.5 text-xs text-muted-foreground">
                          {msg("No statuses loaded")}
                        </p>
                      ) : (
                        availableStatuses.map((st) => {
                          const active = selectedStatuses.includes(st);
                          return (
                            <button
                              key={st}
                              type="button"
                              onClick={() =>
                                setSelectedStatuses((prev) =>
                                  prev.includes(st) ? prev.filter((x) => x !== st) : [...prev, st],
                                )
                              }
                              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
                            >
                              <Check
                                className={cn("size-3.5 shrink-0", active ? "opacity-100" : "opacity-0")}
                              />
                              <span className="truncate">{st}</span>
                            </button>
                          );
                        })
                      )}
                    </PopoverContent>
                  </Popover>
                ) : null}

                {view === "list" && (
                  <JiraSortMenu
                    columns={visibleColumnDefs}
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={(column, direction) => {
                      setSortColumn(column);
                      setSortDirection(direction);
                    }}
                  />
                )}
                <div className="flex shrink-0 items-center gap-2 text-2xs text-muted-foreground tabular-nums">
                  {view === "list" ? (
                    <DropdownMenu>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-xs" aria-label={msg("Columns")}>
                              <Columns3 className="size-3.5" />
                            </Button>
                          </DropdownMenuTrigger>
                        </TooltipTrigger>
                        <TooltipContent side="bottom">{msg("Columns")}</TooltipContent>
                      </Tooltip>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>{msg("Columns")}</DropdownMenuLabel>
                        {JIRA_LIST_COLUMNS.filter((c) => !c.locked).map((col) => (
                          <DropdownMenuCheckboxItem
                            key={col.id}
                            checked={visibleColumns.has(col.id)}
                            onSelect={(event) => event.preventDefault()}
                            onCheckedChange={() => handleToggleColumn(col.id)}
                          >
                            {msg(col.label)}
                          </DropdownMenuCheckboxItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
              </>
            }
          />

          <RailPageBody className="jira-body">
            <div
              style={jiraListGridStyle(visibleColumnDefs, keyIndent)}
              className="@container relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
              aria-busy={busy || undefined}
            >
              <JiraProgress active={busy} />
              <RailPageScroll
                ref={setIssueViewport}
                data-stale={stale || undefined}
                inert={stale}
                className={
                  view === "board"
                    ? "flex min-h-0 flex-1 flex-col overflow-hidden"
                    : "flex min-h-0 flex-1 flex-col overflow-auto scrollbar-sleek"
                }
              >
                {view === "list" ? (
                  <JiraIssueSortHeader
                    columns={visibleColumnDefs}
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onToggleSort={handleToggleSort}
                  />
                ) : null}

                {issuesQuery.error ? (
                  <div
                    role="alert"
                    className="flex items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-(--rail-page-gutter) py-3 text-sm text-destructive"
                  >
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{errorText(issuesQuery.error)}</span>
                    <RefreshButton variant="outline" size="xs" onRefresh={refresh} pending={issuesQuery.isFetching}>{msg("Retry")}</RefreshButton>
                  </div>
                ) : null}

                {(issuesQuery.isLoading || issuesQuery.isPlaceholderData) && issues.length === 0 ? view === "board" ? <JiraBoardSkeleton /> : (
                  <SkeletonRows rows={10} icon trailing className="divide-y divide-border/50" rowClassName="h-[34px] px-(--rail-page-gutter) py-0" />
                ) : !issuesQuery.isLoading &&
                  issues.length === 0 &&
                  !issuesQuery.error &&
                  (hasActiveFilters || !(view === "board" && statusOrderQuery.data?.columns?.length)) ? (
                  <TaskEmpty
                    kind={hasActiveFilters ? "search" : "issues"}
                    title={msg("No Jira issues found")}
                    description={
                      hasActiveFilters
                        ? msg("Try adjusting your search or filters.")
                        : msg("No matching Jira issues")
                    }
                    action={hasActiveFilters ? msg("Reset filters") : undefined}
                    onAction={() => {
                      setSearchInput("");
                      setDebouncedQuery("");
                      setSelectedStatuses([]);
                      setCurrentSprint(false);
                      setFavouriteFilterId("");
                      setTab("all");
                    }}
                  />
                ) : view === "board" ? (
                  <JiraBoard
                    issues={issues}
                    columns={columns}
                    selected={selected}
                    movable={!stale}
                    move={move}
                    chatsFor={chatsFor}
                    actions={actions}
                  />
                ) : (
                  <JiraIssueList
                    viewport={issueViewport}
                    tree={tree}
                    visibleColumns={visibleColumns}
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    selectedIssue={selected}
                    onSelectIssue={actions.select}
                    onStartChat={actions.chat}
                    chatsFor={chatsFor}
                    getIssueWorkspaces={(issue) => findIssueWorkspaces(issue, workspaces)}
                    statusOrder={statusOrderQuery.data}
                  />
                )}
              </RailPageScroll>
              {issuesQuery.hasNextPage && (
                <div className="flex shrink-0 justify-center border-t py-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={issuesQuery.isFetching}
                    onClick={() => void issuesQuery.fetchNextPage()}
                  >
                    {issuesQuery.isFetchingNextPage && <BusyIcon />}
                    {issuesQuery.isFetchingNextPage ? msg("Loading…") : msg("Load more")}
                  </Button>
                </div>
              )}
            </div>
          </RailPageBody>
        </>
  );
}
