import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Columns3,
  List,
  ListFilter,
  Loader2,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { SelectField } from "../../../shared/ui/select";
import { Switch } from "../../../shared/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { getReviewPreferences } from "../preferences";
import { jiraApi } from "./api";
import {
  JIRA_LIST_COLUMNS,
  issueMatchesWorkspace,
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
import { RailPageHeader } from "../../rail-page/RailPage";
import { JiraProjectPicker } from "./JiraProjectPicker";
import { JiraIssueList } from "./JiraIssueList";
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
    enabled: connected && viewMode === "board" && Boolean(projectKey),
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

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <RailPageHeader
        title={msg("Tasks")}
        scope={
          <>
            {headerScope}
            {connected && sites.length > 1 && (
              <SelectField
                size="xs"
                className="max-w-[180px] min-w-0"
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
            )}
            {connected && (
              <JiraProjectPicker
                projects={projects}
                selectedProjectKey={projectKey}
                onSelect={handleSelectProject}
                loading={projectsQuery.isLoading}
              />
            )}
          </>
        }
      >
        <Button
          aria-label={msg("Refresh")}
          size="icon-toolbar"
          variant="ghost"
          aria-busy={refreshing}
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshIcon busy={refreshing} size={14} />
        </Button>
        {connected && projects.length > 0 && (
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="size-3.5" />
            {msg("Create")}
          </Button>
        )}
      </RailPageHeader>

      {!statusQuery.isLoading && !connected ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <p className="text-sm font-medium text-foreground">
            {msg("Connect Jira to manage issues here")}
          </p>
          <p className="max-w-md text-xs text-muted-foreground">
            {msg(
              "Browse projects, inspect and edit issues, transition statuses, and create tasks without leaving Hunklo.",
            )}
          </p>
          <Button
            size="sm"
            onClick={() =>
              useRouterStore.getState().navigate({ screen: "settings", settingsSection: "integrations" })
            }
          >
            {msg("Open Jira Settings")}
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4">
            <div role="tablist" aria-label={msg("Jira issue views")} className="flex items-center gap-4">
              {JIRA_TABS.map((item) => {
                const active = tab === item.id && !favouriteFilterId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTab(item.id);
                      if (favouriteFilterId) setFavouriteFilterId("");
                    }}
                    className={cn(
                      "-mb-px border-b-2 py-2.5 text-xs font-medium whitespace-nowrap transition-colors",
                      active
                        ? "border-foreground text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {msg(item.label)}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 py-1.5">
              <Popover open={favouritesOpen} onOpenChange={setFavouritesOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant={favouriteFilterId ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 gap-1.5 px-2 text-xs font-normal text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
                  >
                    <Star className={cn("size-3.5", favouriteFilterId && "fill-current text-amber-500")} />
                    <span className="max-w-[140px] truncate">
                      {activeFavouriteFilter ? activeFavouriteFilter.name : msg("Favourite filters")}
                    </span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-[240px] p-1">
                  {favouriteFilterId && (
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
                  )}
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
                          <Check className={cn("size-3.5 shrink-0", active ? "opacity-100" : "opacity-0")} />
                          <span className="truncate">{flt.name}</span>
                        </button>
                      );
                    })
                  )}
                </PopoverContent>
              </Popover>

              <Popover open={savedOpen} onOpenChange={setSavedOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1.5 px-2 text-xs font-normal text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
                  >
                    <ListFilter className="size-3.5" />
                    <span>{msg("Saved filters")}</span>
                    {savedPresets.length > 0 && (
                      <span className="rounded-full bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
                        {savedPresets.length}
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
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

              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant={selectedStatuses.length > 0 ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 gap-1.5 px-2 text-xs font-normal text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
                  >
                    <ListFilter className="size-3.5" />
                    <span>{msg("Filters")}</span>
                    {selectedStatuses.length > 0 && (
                      <span className="rounded-full bg-primary/15 px-1.5 font-mono text-[10px] text-primary">
                        {selectedStatuses.length}
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-[220px] p-1">
                  <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                    {msg("Status")}
                  </div>
                  {selectedStatuses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedStatuses([])}
                      className="mb-1 w-full rounded-sm px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      {msg("Clear status filter")}
                    </button>
                  )}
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
                          <Check className={cn("size-3.5 shrink-0", active ? "opacity-100" : "opacity-0")} />
                          <span className="truncate">{st}</span>
                        </button>
                      );
                    })
                  )}

                  {viewMode === "list" && (
                    <>
                      <div className="my-1 border-t border-border" />
                      <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                        {msg("Columns")}
                      </div>
                      {JIRA_LIST_COLUMNS.filter((c) => !c.locked).map((col) => {
                        const checked = visibleColumns.has(col.id);
                        return (
                          <button
                            key={col.id}
                            type="button"
                            onClick={() => handleToggleColumn(col.id)}
                            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
                          >
                            <Check className={cn("size-3.5 shrink-0", checked ? "opacity-100" : "opacity-0")} />
                            <span>{msg(col.label)}</span>
                          </button>
                        );
                      })}
                    </>
                  )}
                </PopoverContent>
              </Popover>

              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
                <input
                  ref={searchInputRef}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={msg("Search issues…")}
                  aria-label={msg("Search Jira issues")}
                  className="h-7 w-[195px] rounded-md border border-input bg-background pr-9 pl-8 text-xs outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring"
                />
                {searchInput ? (
                  <button
                    type="button"
                    onClick={() => setSearchInput("")}
                    className="absolute right-2 text-muted-foreground hover:text-foreground"
                    aria-label={msg("Clear search")}
                  >
                    <X className="size-3" />
                  </button>
                ) : (
                  <kbd className="pointer-events-none absolute right-1.5 rounded border border-border bg-muted/60 px-1 py-0.5 font-sans text-[10px] leading-none text-muted-foreground">
                    ⌘F
                  </kbd>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-4 py-1.5">
            <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              {msg("Jira issues")}
            </span>

            <div className="flex items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none hover:text-foreground">
                <Switch
                  size="compact"
                  checked={currentSprint}
                  onCheckedChange={setCurrentSprint}
                  aria-label={msg("Current sprint")}
                />
                <span>{msg("Current sprint")}</span>
              </label>

              <ToggleGroup
                type="single"
                size="sm"
                value={viewMode}
                onValueChange={(val) => {
                  if (val === "list" || val === "board") handleViewModeChange(val);
                }}
                className="rounded-md border border-border bg-background/60 p-0.5"
              >
                <ToggleGroupItem value="list" className="h-6 gap-1.5 px-2.5 text-xs">
                  <List className="size-3.5" />
                  <span>{msg("List")}</span>
                </ToggleGroupItem>
                <ToggleGroupItem value="board" className="h-6 gap-1.5 px-2.5 text-xs">
                  <Columns3 className="size-3.5" />
                  <span>{msg("Board")}</span>
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <span className="text-xs text-muted-foreground tabular-nums">
              {msg("Showing {{count}}", { count: issues.length })}
            </span>
          </div>

          {issuesQuery.error && (
            <div
              role="alert"
              className="border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive"
            >
              {String(issuesQuery.error)}
            </div>
          )}

          {issuesQuery.isLoading ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {msg("Loading Jira issues…")}
            </div>
          ) : issues.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <p className="text-sm text-muted-foreground">{msg("No matching Jira issues")}</p>
              {hasActiveFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs"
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
              )}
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
            />
          )}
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
