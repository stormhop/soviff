import { Input } from "../../../shared/ui/input";
import { TasksWindowButton } from "../TasksWindowButton";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Columns3, List, ListFilter, Loader2, Plus, Star, Trash2, X } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { SelectField } from "../../../shared/ui/select";
import { Switch } from "../../../shared/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../shared/ui/tooltip";
import { useRefresh } from "@/components/ui/refresh-icon";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { getReviewPreferences } from "../preferences";
import { JiraIcon } from "../../settings/ui/integrations/JiraIcon";
import { jiraApi } from "./api";
import {
  findIssueWorkspaces,
  JIRA_LIST_COLUMNS,
  issueMatchesWorkspace,
  jiraListGridStyle,
  loadJiraListColumnIds,
  loadSavedJiraPresets,
  loadSavedProjectKey,
  loadSavedViewMode,
  saveJiraListColumnIds,
  saveSavedJiraPresets,
  saveSelectedProjectKey,
  saveViewMode,
  sortJiraIssues,
  type JiraListColumnId,
  type JiraSavedPreset,
} from "./helpers";
import {
  RailPageBody,
  RailPageFilterButton,
  RailPageHeader,
  RailPagePrimaryButton,
  RailPageRefreshButton,
  RailPageScroll,
  RailPageSearchInput,
  RailPageToolbar,
} from "../../rail-page/RailPage";
import { JiraProjectPicker } from "./JiraProjectPicker";
import { JiraIssueList, JiraIssueSortHeader } from "./JiraIssueList";
import { TaskEmpty } from "../TaskEmpty";
import { useAccountSwitch } from "../HostedAccounts";
import { useJiraMove } from "./JiraMove";
import { JiraIssueBoard } from "./JiraIssueBoard";
import { JiraIssueWorkspace } from "./JiraIssueWorkspace";
import { JiraCreateIssueDialog } from "./JiraCreateIssueDialog";
import type { JiraIssue, JiraIssueFilter, JiraSortColumn, JiraSortDirection, JiraViewMode } from "./types";

type JiraTabFilter = JiraIssueFilter | "has-workspace";

const JIRA_TABS: readonly { id: JiraTabFilter; label: string }[] = [
  { id: "assigned", label: "Assigned" },
  { id: "reported", label: "Created by me" },
  { id: "all", label: "All open" },
  { id: "done", label: "Done" },
  { id: "has-workspace", label: "Has workspace" },
];

interface JiraTasksViewProps {
  headerScope?: React.ReactNode;
  activeSite?: string;
}

function startWorkspaceFromJiraIssue(issue: JiraIssue) {
  const branch =
    getReviewPreferences().jiraCasing === "uppercase" ? issue.key.toUpperCase() : issue.key.toLowerCase();
  const context = [`${issue.key}: ${issue.title}`, issue.description ?? ""]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 16000);
  openNewWorkspace("", issue.url, branch, context);
}

export function JiraTasksView({ headerScope, activeSite = "" }: JiraTasksViewProps) {
  const queryClient = useQueryClient();
  const workspacesById = useWorkspacesStore((s) => s.byId);
  const pageRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const { change, busy } = useAccountSwitch();
  const [chosen, setChosen] = useState<number>();
  const [sprint, setSprint] = useState(0);
  const [person, assign] = useState("");
  const [blocked, block] = useState(false);
  const [siteId, setSiteId] = useState<string>(activeSite);
  const [projectKey, setProjectKey] = useState<string>(() => loadSavedProjectKey(activeSite));
  const [tab, setTab] = useState<JiraTabFilter>(() => (loadSavedViewMode() === "board" ? "all" : "assigned"));
  const [favouriteFilterId, setFavouriteFilterId] = useState<string>("");
  const [savedPresets, setSavedPresets] = useState<JiraSavedPreset[]>(() => loadSavedJiraPresets(activeSite));
  const [presetName, setPresetName] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [currentSprint, setCurrentSprint] = useState(false);
  const [viewMode, setViewMode] = useState<JiraViewMode>(() => loadSavedViewMode());
  const [visibleColumns, setVisibleColumns] = useState<Set<JiraListColumnId>>(() => loadJiraListColumnIds());
  const [sortColumn, setSortColumn] = useState<JiraSortColumn>("updated");
  const [sortDirection, setSortDirection] = useState<JiraSortDirection>("desc");
  const [issueViewport, setIssueViewport] = useState<HTMLDivElement | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<JiraIssue | null>(null);
  const previewTrigger = useRef<HTMLElement | null>(null);
  function openPreview(issue: JiraIssue) {
    previewTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelectedIssue(issue);
  }
  function closePreview() {
    setSelectedIssue(null);
    previewTrigger.current?.focus({ preventScroll: true });
  }
  const [createOpen, setCreateOpen] = useState(false);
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
          createOpen ||
          selectedIssue ||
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
  }, [createOpen, selectedIssue]);

  const statusQuery = useQuery({
    queryKey: ["jira-connection-status"],
    staleTime: 30_000,
    queryFn: ({ signal }) => jiraApi.status(signal),
  });

  const connected = statusQuery.data?.connected ?? false;
  const sites = statusQuery.data?.sites ?? [];

  useEffect(() => {
    if (!siteId && statusQuery.data?.activeSiteId) {
      setSiteId(statusQuery.data.activeSiteId);
    }
  }, [siteId, statusQuery.data?.activeSiteId]);

  const projectsQuery = useQuery({
    queryKey: ["jira-projects", siteId],
    enabled: connected,
    staleTime: 60_000,
    queryFn: ({ signal }) => jiraApi.listProjects(siteId || undefined, signal),
  });

  const projects = useMemo(
    () =>
      (projectsQuery.data ?? []).map((p) => {
        if (siteId !== "all") return p;
        const site = sites.find((s) => s.id === p.siteId);
        return { ...p, siteName: [site?.displayName || p.siteName, site?.email].filter(Boolean).join(" · ") };
      }),
    [projectsQuery.data, siteId, sites],
  );
  const filterProjects =
    siteId === "all" ? Array.from(new Map(projects.map((p) => [p.key, p])).values()) : projects;

  const favouriteFiltersQuery = useQuery({
    queryKey: ["jira-favourite-filters", siteId],
    enabled: connected && siteId !== "all",
    staleTime: 120_000,
    queryFn: ({ signal }) => jiraApi.listFavouriteFilters(siteId || undefined, signal),
  });

  const favouriteFilters = favouriteFiltersQuery.data ?? [];
  const activeFavouriteFilter = favouriteFilters.find((f) => f.id === favouriteFilterId);

  useEffect(() => {
    if (projects.length === 0) return;
    if (projectKey && !projects.some((p) => p.key === projectKey)) {
      setProjectKey("");
      saveSelectedProjectKey("", siteId);
    }
  }, [projects, projectKey, siteId]);

  const apiFilter: JiraIssueFilter = tab === "has-workspace" ? "all" : tab;

  const boards = useQuery({
    queryKey: ["jira-boards", siteId, projectKey],
    enabled: connected && !!projectKey && !!siteId && siteId !== "all",
    queryFn: ({ signal }) => jiraApi.boards(siteId, projectKey, signal),
    retry: false,
  });
  const board = boards.data?.find((b) => chosen === undefined || b.id === chosen);
  const boardId = board?.id ?? 0;
  const sprints = useQuery({
    queryKey: ["jira-sprints", siteId, boardId],
    enabled: board?.type === "scrum",
    queryFn: ({ signal }) => jiraApi.sprints(siteId, boardId, signal),
    retry: false,
  });
  const sprintId = sprints.data?.find((x) => x.id === sprint)?.id ?? 0;
  const issuesQuery = useInfiniteQuery({
    queryKey: [
      "jira-issues",
      boardId,
      sprintId,
      blocked,
      siteId,
      projectKey,
      apiFilter,
      favouriteFilterId,
      debouncedQuery,
      selectedStatuses.join(","),
      currentSprint,
    ],
    enabled: connected,
    staleTime: 15_000,
    initialPageParam: {} as Record<string, string>,
    queryFn: ({ signal, pageParam }) =>
      jiraApi.listIssues(
        {
          cursors: pageParam,
          siteId: siteId || undefined,
          boardId,
          sprintId,
          blocked,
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
      previousQuery?.queryKey[4] === siteId && previousQuery.queryKey[5] === projectKey ? previous : undefined,
  });

  const loadedIssues = useMemo(() => {
    const rows = issuesQuery.data?.pages.flatMap((page) => (Array.isArray(page) ? page : page.issues)) ?? [];
    return Array.from(
      new Map(rows.map((issue) => [JSON.stringify([issue.siteId, issue.key]), issue])).values(),
    );
  }, [issuesQuery.data]);

  const statusOrderQuery = useQuery({
    queryKey: ["jira-status-order", siteId, projectKey, boardId],
    enabled: connected && Boolean(projectKey) && siteId !== "all",
    staleTime: 300_000,
    queryFn: ({ signal }) => jiraApi.getProjectStatusOrder(projectKey, siteId || undefined, signal, boardId),
  });

  const moving = useJiraMove(
    () => {
      handleIssueMutated();
      void queryClient.invalidateQueries({ queryKey: ["jira-issue-detail"] });
      void queryClient.invalidateQueries({ queryKey: ["jira-transitions"] });
    },
    boardId ? statusOrderQuery.data?.rank : undefined,
  );
  const workspaces = useMemo(() => Object.values(workspacesById), [workspacesById]);

  const issues = useMemo(() => {
    const raw = loadedIssues.filter((i) => !person || i.assignee?.accountId === person);
    const filtered =
      tab === "has-workspace" ? raw.filter((issue) => issueMatchesWorkspace(issue, workspaces)) : raw;
    return boardId && viewMode === "board" ? filtered : sortJiraIssues(filtered, sortColumn, sortDirection);
  }, [loadedIssues, tab, workspaces, sortColumn, sortDirection, boardId, viewMode, person]);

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

  const { refresh, refreshing } = useRefresh(async () => {
    await Promise.all([
      statusQuery.refetch(),
      ...(connected ? [projectsQuery.refetch(), issuesQuery.refetch()] : []),
      ...(favouriteFiltersQuery.isEnabled ? [favouriteFiltersQuery.refetch()] : []),
      ...(boards.isEnabled ? [boards.refetch()] : []),
      ...(sprints.isEnabled ? [sprints.refetch()] : []),
      ...(statusOrderQuery.isEnabled ? [statusOrderQuery.refetch()] : []),
    ]);
  });

  function handleSelectProject(key: string) {
    setChosen(undefined);
    setSprint(0);
    setSelectedIssue(null);
    if (viewMode === "board") setTab("all");
    assign("");
    block(false);
    setProjectKey(key);
    saveSelectedProjectKey(key, siteId);
    setSelectedStatuses([]);
  }

  function handleViewModeChange(next: JiraViewMode) {
    setViewMode(next);
    saveViewMode(next);
  }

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

  function handleIssueMutated() {
    void queryClient.invalidateQueries({ queryKey: ["jira-issues"] });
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
    setChosen(undefined);
    setSprint(0);
    assign("");
    block(false);
    setProjectKey(preset.projectKey);
    saveSelectedProjectKey(preset.projectKey, siteId);
    const validTab: JiraTabFilter = JIRA_TABS.some((t) => t.id === preset.filter)
      ? (preset.filter as JiraTabFilter)
      : "assigned";
    setTab(validTab);
    setSelectedStatuses(preset.statuses ?? []);
    setCurrentSprint(Boolean(preset.currentSprint));
    setSearchInput(preset.query ?? "");
    setFavouriteFilterId(siteId === "all" ? "" : (preset.favouriteFilterId ?? ""));
    setSavedOpen(false);
  }

  function handleDeletePreset(id: string) {
    const next = savedPresets.filter((p) => p.id !== id);
    setSavedPresets(next);
    saveSavedJiraPresets(next, siteId);
  }

  const hasActiveFilters =
    !!sprintId ||
    Boolean(person) ||
    blocked ||
    Boolean(searchInput) ||
    selectedStatuses.length > 0 ||
    currentSprint ||
    Boolean(favouriteFilterId) ||
    tab !== "all";

  const activeView: JiraTabFilter | null = favouriteFilterId ? null : tab;

  return (
    <div ref={pageRef} className="jira-page flex min-h-0 flex-1 flex-col overflow-hidden">
      <RailPageHeader
        title={msg("Tasks")}
        scope={
          <>
            {headerScope}
            {connected && sites.length === 1 && (
              <span className="jira-site">
                <JiraIcon className="size-3" />
                <span className="truncate">{sites[0].displayName || sites[0].siteUrl}</span>
              </span>
            )}
            {connected && sites.length > 1 ? (
              <SelectField
                size="xs"
                className="max-w-55 min-w-0"
                aria-label={msg("Jira site")}
                value={siteId}
                disabled={busy}
                onValueChange={async (value) => {
                  if (value !== "all" && value !== activeSite) {
                    await change("Jira", "select", value);
                    return;
                  }
                  assign("");
                  block(false);
                  setChosen(undefined);
                  setSprint(0);
                  setSelectedIssue(null);
                  setSelectedStatuses([]);
                  setCurrentSprint(false);
                  setSearchInput("");
                  setSiteId(value);
                  setSavedPresets(loadSavedJiraPresets(value));
                  setDebouncedQuery("");
                  setProjectKey(loadSavedProjectKey(value));
                  setFavouriteFilterId("");
                }}
                options={[
                  { value: "all", label: msg("All Jira sites") },
                  ...sites.map((s) => ({
                    value: s.id,
                    label: [s.displayName, s.email].filter(Boolean).join(" · "),
                  })),
                ]}
              />
            ) : null}
            {connected ? (
              <JiraProjectPicker
                projects={filterProjects}
                selectedProjectKey={projectKey}
                onSelect={handleSelectProject}
                loading={projectsQuery.isLoading}
              />
            ) : null}
          </>
        }
      >
        {connected && (
          <ToggleGroup
            type="single"
            variant="outline"
            size="toolbar-compact"
            value={viewMode}
            aria-label={msg("Jira view")}
            onValueChange={(val) => {
              if (val === "list" || val === "board") handleViewModeChange(val);
            }}
          >
            <ToggleGroupItem value="board">
              <Columns3 className="size-3.5" />
              {msg("Board")}
            </ToggleGroupItem>
            <ToggleGroupItem value="list">
              <List className="size-3.5" />
              {msg("List")}
            </ToggleGroupItem>
          </ToggleGroup>
        )}
        {connected && projects.length > 0 ? (
          <RailPagePrimaryButton
            label={msg("New issue")}
            ariaLabel={msg("New Jira issue")}
            icon={<Plus className="size-3.5" />}
            onClick={() => setCreateOpen(true)}
          />
        ) : null}
        <TasksWindowButton />
        <RailPageRefreshButton label={msg("Refresh")} busy={refreshing} onRefresh={() => void refresh()} />
      </RailPageHeader>

      {statusQuery.isLoading ? (
        <div className="loading-cue mt-4 flex items-center justify-center py-14">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : statusQuery.error ? (
        <TaskEmpty
          kind="error"
          title={msg("Could not connect to Jira")}
          description={String(statusQuery.error)}
          action={msg("Retry")}
          onAction={() => void refresh()}
        />
      ) : !connected ? (
        <RailPageBody>
          <div className="mx-(--rail-page-gutter) mt-4 flex flex-col items-center justify-center rounded-md border border-border/50 bg-muted/50 px-6 py-14 text-center shadow-sm">
            <JiraIcon className="mb-4 size-8 text-muted-foreground/60" />
            <p className="text-base font-medium text-foreground">{msg("Connect your Jira site")}</p>
            <p className="mt-2 max-w-sm text-sm text-muted-foreground">
              {msg("Browse, edit, create, and start work from Jira issues directly from here.")}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <Button
                onClick={() =>
                  useRouterStore.getState().navigate({ screen: "settings", settingsSection: "integrations" })
                }
              >
                {msg("Connect Jira")}
              </Button>
            </div>
          </div>
        </RailPageBody>
      ) : (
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
                    label: msg(boardId && item.id === "all" ? "All" : item.label),
                  }))}
                  onValueChange={(next) => {
                    assign("");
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
                    onCheckedChange={(v) => {
                      setSprint(0);
                      setCurrentSprint(v);
                    }}
                    aria-label={msg("Current sprint")}
                  />
                  <span>{msg("Current sprint")}</span>
                </label>
                {siteId !== "all" && (
                  <Popover open={favouritesOpen} onOpenChange={setFavouritesOpen}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <PopoverTrigger asChild>
                          <Button
                            variant={favouriteFilterId ? "secondary" : "outline"}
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
                            <span className="truncate @max-[54rem]/rail-page:hidden">
                              {activeFavouriteFilter ? activeFavouriteFilter.name : msg("Jira favourites")}
                            </span>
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
                )}

                <Popover open={savedOpen} onOpenChange={setSavedOpen}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          size="toolbar"
                          aria-label={
                            savedPresets.length > 0
                              ? `${msg("Saved filters")} (${savedPresets.length})`
                              : msg("Saved filters")
                          }
                        >
                          <ListFilter className="size-3.5 shrink-0" />
                          <span className="@max-[54rem]/rail-page:hidden">{msg("Saved filters")}</span>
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

                <div className="flex shrink-0 items-center gap-2 text-2xs text-muted-foreground tabular-nums">
                  <span className="@max-[40rem]/rail-page:hidden">{msg("Showing {{count}}", { count: issues.length })}</span>
                  {viewMode === "list" ? (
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

          {moving.dialog}
          {(!!boards.data?.length || boards.error) && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-(--rail-page-gutter) py-2 text-xs">
              {boards.error ? (
                <span className="text-muted-foreground">
                  {msg("Board unavailable. Showing project issues.")}
                </span>
              ) : (
                <SelectField
                  className="max-w-55 shrink-0"
                  aria-label={msg("Board")}
                  size="xs"
                  value={String(boardId)}
                  options={[
                    { value: "0", label: msg("Project issues") },
                    ...(boards.data ?? []).map((b) => ({ value: String(b.id), label: b.name })),
                  ]}
                  onValueChange={(v) => {
                    assign("");
                    block(false);
                    setChosen(Number(v));
                    setSprint(0);
                    setSelectedIssue(null);
                  }}
                />
              )}
              {board?.type === "scrum" && (
                <SelectField
                  size="xs"
                  className="max-w-55 shrink-0"
                  aria-label={msg("Sprint")}
                  value={String(sprintId)}
                  options={[
                    { value: "0", label: msg("All sprints") },
                    ...(sprints.data ?? []).map((x) => ({ value: String(x.id), label: x.name })),
                  ]}
                  onValueChange={(v) => {
                    setSprint(Number(v));
                    setCurrentSprint(false);
                  }}
                />
              )}
              {sprints.error && <span role="alert">{String(sprints.error)}</span>}
              <Button
                size="sm"
                className="@max-[48rem]/rail-page:hidden"
                variant={activeView === "all" ? "secondary" : "ghost"}
                onClick={() => {
                  assign("");
                  block(false);
                  setTab("all");
                  setFavouriteFilterId("");
                }}
              >
                {msg("All")}
              </Button>
              <Button
                size="sm"
                className="@max-[48rem]/rail-page:hidden"
                variant={activeView === "assigned" ? "secondary" : "ghost"}
                onClick={() => {
                  assign("");
                  setTab("assigned");
                  setFavouriteFilterId("");
                }}
              >
                {msg("Assigned to me")}
              </Button>
              {boardId > 0 && (
                <>
                  <Button
                    size="sm"
                    variant={blocked ? "secondary" : "ghost"}
                    aria-pressed={blocked}
                    onClick={() => block(!blocked)}
                  >
                    {msg("Blocked")}
                  </Button>
                  <SelectField
                    size="xs"
                    className="max-w-44"
                    aria-label={msg("Assignee")}
                    value={person}
                    onValueChange={(v) => {
                      if (v && tab === "assigned") setTab("all");
                      assign(v);
                    }}
                    options={[
                      { value: "", label: msg("Assignee") },
                      ...Array.from(
                        new Map(
                          loadedIssues.flatMap((i) =>
                            i.assignee ? [[i.assignee.accountId, i.assignee.displayName] as const] : [],
                          ),
                        ),
                        ([value, label]) => ({ value, label }),
                      ),
                    ]}
                  />
                </>
              )}
            </div>
          )}
          <RailPageBody className="jira-body">
            <div
              style={jiraListGridStyle(visibleColumnDefs)}
              className="@container flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
            >
              <RailPageScroll
                ref={setIssueViewport}
                className={
                  viewMode === "board"
                    ? "flex min-h-0 flex-1 flex-col overflow-hidden"
                    : "flex min-h-0 flex-1 flex-col overflow-auto scrollbar-sleek"
                }
              >
                {viewMode === "list" ? (
                  <JiraIssueSortHeader
                    columns={visibleColumnDefs}
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onToggleSort={handleToggleSort}
                  />
                ) : null}

                {projectsQuery.error && (
                  <p className="px-4 py-2 text-sm text-destructive" role="alert">
                    {String(projectsQuery.error)}
                  </p>
                )}
                {issuesQuery.error ? (
                  <div
                    role="alert"
                    className="border-b border-destructive/30 bg-destructive/10 px-(--rail-page-gutter) py-3 text-sm text-destructive"
                  >
                    {String(issuesQuery.error)}
                  </div>
                ) : null}

                {(issuesQuery.isLoading || issuesQuery.isPlaceholderData) && issues.length === 0 ? (
                  <div className="loading-cue divide-y divide-border/50">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="px-(--rail-page-gutter) py-3">
                        <div className="h-4 w-4/5 animate-pulse rounded bg-muted/70" />
                        <div className="mt-2 h-3 w-3/5 animate-pulse rounded bg-muted/60" />
                      </div>
                    ))}
                  </div>
                ) : !issuesQuery.isLoading &&
                  issues.length === 0 &&
                  !issuesQuery.error &&
                  (hasActiveFilters || !(viewMode === "board" && statusOrderQuery.data?.columns?.length)) ? (
                  <TaskEmpty
                    kind={hasActiveFilters ? "search" : "issues"}
                    title={msg("No Jira issues found")}
                    description={
                      hasActiveFilters
                        ? msg("Try adjusting your search or filters.")
                        : msg("No matching Jira issues")
                    }
                    action={hasActiveFilters ? msg("Reset filters") : msg("Refresh")}
                    onAction={() => {
                      if (!hasActiveFilters) return void refresh();
                      setSearchInput("");
                      setDebouncedQuery("");
                      setSelectedStatuses([]);
                      setSprint(0);
                      setCurrentSprint(false);
                      setFavouriteFilterId("");
                      assign("");
                      block(false);
                      setTab("all");
                    }}
                  />
                ) : viewMode === "board" ? (
                  <JiraIssueBoard
                    move={moving.drop}
                    busy={moving.busy || siteId === "all"}
                    issues={issues}
                    statusOrder={statusOrderQuery.data}
                    selectedIssue={selectedIssue}
                    onSelectIssue={openPreview}
                    onStartWorkspace={startWorkspaceFromJiraIssue}
                    getIssueWorkspaces={(issue) => findIssueWorkspaces(issue, workspaces)}
                  />
                ) : (
                  <JiraIssueList
                    viewport={issueViewport}
                    issues={issues}
                    visibleColumns={visibleColumns}
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onToggleSort={handleToggleSort}
                    selectedIssue={selectedIssue}
                    onSelectIssue={openPreview}
                    onStartWorkspace={startWorkspaceFromJiraIssue}
                    onOpenWorkspace={(workspaceId) =>
                      useRouterStore.getState().navigate({ screen: "workspaces", workspaceId })
                    }
                    getIssueWorkspaces={(issue) => findIssueWorkspaces(issue, workspaces)}
                    statusOrder={statusOrderQuery.data}
                    showSiteContext={siteId === "all"}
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
                    {issuesQuery.isFetchingNextPage ? msg("Loading…") : msg("Load more")}
                  </Button>
                </div>
              )}
            </div>
            <JiraIssueWorkspace
              pageRef={pageRef}
              key={selectedIssue ? `${selectedIssue.siteId ?? ""}:${selectedIssue.key}` : ""}
              workspaces={selectedIssue ? findIssueWorkspaces(selectedIssue, workspaces) : []}
              issue={selectedIssue}
              onClose={closePreview}
              onStartWorkspace={startWorkspaceFromJiraIssue}
              onIssueMutated={handleIssueMutated}
            />
          </RailPageBody>
        </>
      )}

      <JiraCreateIssueDialog
        open={createOpen}
        projects={projects}
        defaultProjectKey={projectKey}
        onClose={() => setCreateOpen(false)}
        onCreated={() => handleIssueMutated()}
      />
    </div>
  );
}
