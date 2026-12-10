import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Columns3,
  List,
  ListFilter,
  Loader2,
  Plus,
  Star,
  Trash2,
  X,
} from "lucide-react";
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
  RailPageViews,
} from "../../rail-page/RailPage";
import { JiraProjectPicker } from "./JiraProjectPicker";
import { JiraIssueList, JiraIssueSortHeader } from "./JiraIssueList";
import { JiraIssueBoard } from "./JiraIssueBoard";
import { JiraIssueWorkspace } from "./JiraIssueWorkspace";
import { JiraCreateIssueDialog } from "./JiraCreateIssueDialog";
import type {
  JiraIssue,
  JiraIssueFilter,
  JiraSortColumn,
  JiraSortDirection,
  JiraViewMode,
} from "./types";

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
}

function startWorkspaceFromJiraIssue(issue: JiraIssue) {
  const branch =
    getReviewPreferences().jiraCasing === "uppercase"
      ? issue.key.toUpperCase()
      : issue.key.toLowerCase();
  const context = [`${issue.key}: ${issue.title}`, issue.description ?? ""]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 16000);
  openNewWorkspace("", issue.url, branch, context);
}

export function JiraTasksView({ headerScope }: JiraTasksViewProps) {
  const queryClient = useQueryClient();
  const workspacesById = useWorkspacesStore((s) => s.byId);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [siteId, setSiteId] = useState<string>("");
  const [projectKey, setProjectKey] = useState<string>(() => loadSavedProjectKey());
  const [tab, setTab] = useState<JiraTabFilter>("assigned");
  const [favouriteFilterId, setFavouriteFilterId] = useState<string>("");
  const [savedPresets, setSavedPresets] = useState<JiraSavedPreset[]>(() => loadSavedJiraPresets());
  const [presetName, setPresetName] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [currentSprint, setCurrentSprint] = useState(false);
  const [viewMode, setViewMode] = useState<JiraViewMode>(() => loadSavedViewMode());
  const [visibleColumns, setVisibleColumns] = useState<Set<JiraListColumnId>>(() =>
    loadJiraListColumnIds(),
  );
  const [sortColumn, setSortColumn] = useState<JiraSortColumn>("updated");
  const [sortDirection, setSortDirection] = useState<JiraSortDirection>("desc");
  const [selectedIssue, setSelectedIssue] = useState<JiraIssue | null>(null);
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
        if (createOpen || selectedIssue) return;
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

  const projects = projectsQuery.data ?? [];

  const favouriteFiltersQuery = useQuery({
    queryKey: ["jira-favourite-filters", siteId],
    enabled: connected,
    staleTime: 120_000,
    queryFn: ({ signal }) => jiraApi.listFavouriteFilters(siteId || undefined, signal),
  });

  const favouriteFilters = favouriteFiltersQuery.data ?? [];
  const activeFavouriteFilter = favouriteFilters.find((f) => f.id === favouriteFilterId);

  useEffect(() => {
    if (projects.length === 0) return;
    if (projectKey && !projects.some((p) => p.key === projectKey)) {
      setProjectKey("");
      saveSelectedProjectKey("");
    }
  }, [projects, projectKey]);

  const apiFilter: JiraIssueFilter = tab === "has-workspace" ? "all" : tab;

  const issuesQuery = useQuery({
    queryKey: [
      "jira-issues",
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
    queryFn: ({ signal }) =>
      jiraApi.listIssues(
        {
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
  });

  const statusOrderQuery = useQuery({
    queryKey: ["jira-status-order", siteId, projectKey],
    enabled: connected && Boolean(projectKey),
    staleTime: 300_000,
    queryFn: ({ signal }) =>
      jiraApi.getProjectStatusOrder(projectKey, siteId || undefined, signal),
  });

  const workspaces = useMemo(() => Object.values(workspacesById), [workspacesById]);

  const issues = useMemo(() => {
    const raw = issuesQuery.data ?? [];
    const filtered =
      tab === "has-workspace"
        ? raw.filter((issue) => issueMatchesWorkspace(issue, workspaces))
        : raw;
    return sortJiraIssues(filtered, sortColumn, sortDirection);
  }, [issuesQuery.data, tab, workspaces, sortColumn, sortDirection]);

  const visibleColumnDefs = useMemo(
    () => JIRA_LIST_COLUMNS.filter((c) => visibleColumns.has(c.id)),
    [visibleColumns],
  );

  const availableStatuses = useMemo(() => {
    const names = new Set<string>();
    for (const issue of issuesQuery.data ?? []) {
      if (issue.status.name) names.add(issue.status.name);
    }
    for (const s of selectedStatuses) names.add(s);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [issuesQuery.data, selectedStatuses]);

  const { refresh, refreshing } = useRefresh(async () => {
    await Promise.all([
      statusQuery.refetch(),
      projectsQuery.refetch(),
      favouriteFiltersQuery.refetch(),
      issuesQuery.refetch(),
    ]);
  });

  function handleSelectProject(key: string) {
    setProjectKey(key);
    saveSelectedProjectKey(key);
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
    saveSavedJiraPresets(next);
    setPresetName("");
  }

  function handleApplyPreset(preset: JiraSavedPreset) {
    setProjectKey(preset.projectKey);
    saveSelectedProjectKey(preset.projectKey);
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
    saveSavedJiraPresets(next);
  }

  const hasActiveFilters =
    Boolean(searchInput) ||
    selectedStatuses.length > 0 ||
    currentSprint ||
    Boolean(favouriteFilterId) ||
    tab !== "all";

  const activeView: JiraTabFilter | null = favouriteFilterId ? null : tab;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <RailPageHeader
        title={msg("Tasks")}
        scope={
          <>
            {headerScope}
            {connected && sites.length > 1 ? (
              <SelectField
                size="xs"
                className="max-w-55 min-w-0"
                aria-label={msg("Jira site")}
                value={siteId}
                onValueChange={(value) => {
                  setSiteId(value);
                  setProjectKey("");
                  saveSelectedProjectKey("");
                  setFavouriteFilterId("");
                }}
                options={[
                  { value: "all", label: msg("All Jira sites") },
                  ...sites.map((s) => ({ value: s.id, label: s.displayName })),
                ]}
              />
            ) : null}
            {connected ? (
              <JiraProjectPicker
                projects={projects}
                selectedProjectKey={projectKey}
                onSelect={handleSelectProject}
                loading={projectsQuery.isLoading}
              />
            ) : null}
          </>
        }
      >
        <RailPageRefreshButton
          label={msg("Refresh")}
          busy={refreshing}
          onRefresh={() => void refresh()}
        />
        {connected && projects.length > 0 ? (
          <RailPagePrimaryButton
            label={msg("Create")}
            ariaLabel={msg("New Jira issue")}
            icon={<Plus className="size-3.5" />}
            onClick={() => setCreateOpen(true)}
          />
        ) : null}
      </RailPageHeader>

      {statusQuery.isLoading ? (
        <div className="mt-4 flex items-center justify-center py-14">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : !connected ? (
        <RailPageBody>
          <div className="mx-(--rail-page-gutter) mt-4 flex flex-col items-center justify-center rounded-md border border-border/50 bg-muted/50 px-6 py-14 text-center shadow-sm">
            <JiraIcon className="mb-4 size-8 text-muted-foreground/60" />
            <p className="text-base font-medium text-foreground">
              {msg("Connect your Jira site")}
            </p>
            <p className="mt-2 max-w-sm text-sm text-muted-foreground">
              {msg(
                "Browse, edit, create, and start work from Jira issues directly from here.",
              )}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <Button
                onClick={() =>
                  useRouterStore
                    .getState()
                    .navigate({ screen: "settings", settingsSection: "integrations" })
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
              <RailPageViews
                label={msg("Jira issue views")}
                value={activeView}
                onValueChange={(next) => {
                  setTab(next);
                  if (favouriteFilterId) setFavouriteFilterId("");
                }}
                onReselect={(current) => {
                  setTab(current);
                  if (favouriteFilterId) setFavouriteFilterId("");
                }}
                items={JIRA_TABS.map((item) => ({
                  value: item.id,
                  label: msg(item.label),
                }))}
              />
            }
            end={
              <>
                <Popover open={favouritesOpen} onOpenChange={setFavouritesOpen}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <PopoverTrigger asChild>
                        <Button
                          variant={favouriteFilterId ? "secondary" : "outline"}
                          size="toolbar"
                          aria-label={activeFavouriteFilter ? activeFavouriteFilter.name : msg("Jira favourites")}
                          className="max-w-44"
                        >
                          <Star
                            className={cn(
                              "size-3.5 shrink-0",
                              favouriteFilterId && "fill-current text-amber-500",
                            )}
                          />
                          <span className="truncate @max-[78rem]/rail-page:hidden">
                            {activeFavouriteFilter
                              ? activeFavouriteFilter.name
                              : msg("Jira favourites")}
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
                        className="mb-1 flex w-full items-center gap-1.5 rounded-sm px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <X className="size-3" />
                        {msg("Clear filter")}
                      </button>
                    ) : null}
                    {favouriteFiltersQuery.isLoading ? (
                      <div className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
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
                              className={cn(
                                "size-3.5 shrink-0",
                                active ? "opacity-100" : "opacity-0",
                              )}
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
                          variant="outline"
                          size="toolbar"
                          aria-label={
                            savedPresets.length > 0
                              ? `${msg("Saved filters")} (${savedPresets.length})`
                              : msg("Saved filters")
                          }
                        >
                          <ListFilter className="size-3.5 shrink-0" />
                          <span className="@max-[78rem]/rail-page:hidden">{msg("Saved filters")}</span>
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
                      <input
                        value={presetName}
                        onChange={(e) => setPresetName(e.target.value)}
                        placeholder={msg("Filter name…")}
                        aria-label={msg("Filter name…")}
                        className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring"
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
                      <p className="px-1 py-1.5 text-xs text-muted-foreground">
                        {msg("No saved filters")}
                      </p>
                    ) : (
                      <div className="max-h-[220px] space-y-0.5 overflow-y-auto">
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
                      <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                        {msg("Status")}
                      </div>
                      {selectedStatuses.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setSelectedStatuses([])}
                          className="mb-1 w-full rounded-sm px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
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
                                className={cn(
                                  "size-3.5 shrink-0",
                                  active ? "opacity-100" : "opacity-0",
                                )}
                              />
                              <span className="truncate">{st}</span>
                            </button>
                          );
                        })
                      )}
                    </PopoverContent>
                  </Popover>
                ) : null}

                <RailPageSearchInput
                  inputRef={searchInputRef}
                  value={searchInput}
                  onChange={setSearchInput}
                  onClear={() => setSearchInput("")}
                  placeholder={
                    tab === "has-workspace"
                      ? msg("Search linked issues")
                      : msg("Search issues or enter JQL, e.g. project = ABC")
                  }
                  ariaLabel={msg("Search Jira issues")}
                />
              </>
            }
          />

          <RailPageBody>
            <div
              style={jiraListGridStyle(visibleColumnDefs)}
              className="@container flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
            >
              <div className="flex min-h-10 flex-none flex-wrap items-center justify-between gap-3 border-b border-border/50 bg-muted/35 px-(--rail-page-gutter) py-1">
                <div className="min-w-0 text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                  {msg("Jira issues")}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground select-none">
                    <Switch
                      checked={currentSprint}
                      disabled={tab === "has-workspace"}
                      onCheckedChange={setCurrentSprint}
                      aria-label={msg("Current sprint")}
                    />
                    <span>{msg("Current sprint")}</span>
                  </label>

                  <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    value={viewMode}
                    aria-label={msg("Jira view")}
                    onValueChange={(val) => {
                      if (val === "list" || val === "board") handleViewModeChange(val);
                    }}
                  >
                    <ToggleGroupItem value="list">
                      <List className="size-3.5" />
                      {msg("List")}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="board">
                      <Columns3 className="size-3.5" />
                      {msg("Board")}
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>

                <div className="flex shrink-0 items-center gap-2 text-2xs text-muted-foreground tabular-nums">
                  <span>{msg("Showing {{count}}", { count: issues.length })}</span>
                  {viewMode === "list" ? (
                    <DropdownMenu>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label={msg("Columns")}
                            >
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
              </div>

              <RailPageScroll
                className={
                  viewMode === "board"
                    ? "flex min-h-0 flex-1 flex-col overflow-hidden"
                    : "min-h-0 flex-1 overflow-auto scrollbar-sleek"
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

                {issuesQuery.error ? (
                  <div
                    role="alert"
                    className="border-b border-destructive/30 bg-destructive/10 px-(--rail-page-gutter) py-3 text-sm text-destructive"
                  >
                    {String(issuesQuery.error)}
                  </div>
                ) : null}

                {issuesQuery.isLoading && issues.length === 0 ? (
                  <div className="divide-y divide-border/50">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="px-(--rail-page-gutter) py-3">
                        <div className="h-4 w-4/5 animate-pulse rounded bg-muted/70" />
                        <div className="mt-2 h-3 w-3/5 animate-pulse rounded bg-muted/60" />
                      </div>
                    ))}
                  </div>
                ) : !issuesQuery.isLoading && issues.length === 0 && !issuesQuery.error ? (
                  <div className="px-4 py-10 text-center">
                    <p className="text-sm font-medium text-foreground">
                      {msg("No Jira issues found")}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {msg("No matching Jira issues")}
                    </p>
                    {hasActiveFilters ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="mt-3 text-xs"
                        onClick={() => {
                          setSearchInput("");
                          setSelectedStatuses([]);
                          setCurrentSprint(false);
                          setFavouriteFilterId("");
                          setTab("all");
                        }}
                      >
                        {msg("Reset filters")}
                      </Button>
                    ) : null}
                  </div>
                ) : viewMode === "board" ? (
                  <JiraIssueBoard
                    issues={issues}
                    statusOrder={statusOrderQuery.data}
                    selectedKey={selectedIssue?.key}
                    onSelectIssue={setSelectedIssue}
                    onStartWorkspace={startWorkspaceFromJiraIssue}
                    onRefresh={handleIssueMutated}
                  />
                ) : (
                  <JiraIssueList
                    issues={issues}
                    visibleColumns={visibleColumns}
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onToggleSort={handleToggleSort}
                    selectedKey={selectedIssue?.key}
                    onSelectIssue={setSelectedIssue}
                    onStartWorkspace={startWorkspaceFromJiraIssue}
                    onOpenWorkspace={(workspaceId) =>
                      useRouterStore
                        .getState()
                        .navigate({ screen: "workspaces", workspaceId })
                    }
                    getIssueWorkspaces={(issue) => findIssueWorkspaces(issue, workspaces)}
                    statusOrder={statusOrderQuery.data}
                    showSiteContext={siteId === "all"}
                  />
                )}
              </RailPageScroll>
            </div>
          </RailPageBody>
        </>
      )}

      <JiraIssueWorkspace
        issue={selectedIssue}
        onClose={() => setSelectedIssue(null)}
        onStartWorkspace={startWorkspaceFromJiraIssue}
        onIssueMutated={handleIssueMutated}
      />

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
