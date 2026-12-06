import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Columns3,
  Kanban,
  List,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { SelectField } from "../../../shared/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { useRouterStore } from "../../../shared/router/hash-router";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { getReviewPreferences } from "../preferences";
import { jiraApi } from "./api";
import {
  JIRA_LIST_COLUMNS,
  loadJiraListColumnIds,
  loadSavedProjectKey,
  loadSavedViewMode,
  saveJiraListColumnIds,
  saveSelectedProjectKey,
  saveViewMode,
  sortJiraIssues,
  type JiraListColumnId,
} from "./helpers";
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

interface JiraTasksViewProps {
  headerLeft?: React.ReactNode;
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

export function JiraTasksView({ headerLeft }: JiraTasksViewProps) {
  const queryClient = useQueryClient();

  const [siteId, setSiteId] = useState<string>("");
  const [projectKey, setProjectKey] = useState<string>(() => loadSavedProjectKey());
  const [filter, setFilter] = useState<JiraIssueFilter>("all");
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

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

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

  useEffect(() => {
    if (projects.length === 0) return;
    if (projectKey && !projects.some((p) => p.key === projectKey)) {
      setProjectKey("");
      saveSelectedProjectKey("");
    }
  }, [projects, projectKey]);

  const issuesQuery = useQuery({
    queryKey: [
      "jira-issues",
      siteId,
      projectKey,
      filter,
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
          filter,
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

  const issues = useMemo(
    () => sortJiraIssues(issuesQuery.data ?? [], sortColumn, sortDirection),
    [issuesQuery.data, sortColumn, sortDirection],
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

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {headerLeft}
          {connected && sites.length > 1 && (
            <SelectField
              size="sm"
              className="h-7 max-w-[180px] text-xs"
              aria-label={msg("Jira site")}
              value={siteId}
              onValueChange={(value) => {
                setSiteId(value);
                setProjectKey("");
                saveSelectedProjectKey("");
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
        </div>

        <div className="flex items-center gap-1.5">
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
            <Button
              size="sm"
              className="h-7 gap-1 px-2.5 text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-3.5" />
              {msg("New issue")}
            </Button>
          )}
        </div>
      </header>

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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={msg("Search issues or key…")}
                  aria-label={msg("Search Jira issues")}
                  className="h-7 w-[210px] rounded-md border border-input bg-background pr-7 pl-8 text-xs outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => setSearchInput("")}
                    className="absolute right-2 text-muted-foreground hover:text-foreground"
                    aria-label={msg("Clear search")}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>

              <ToggleGroup
                type="single"
                size="sm"
                value={filter}
                onValueChange={(val) => {
                  if (val) setFilter(val as JiraIssueFilter);
                }}
                className="rounded-md border border-border p-0.5"
              >
                <ToggleGroupItem value="all" className="h-6 px-2 text-xs">
                  {msg("All")}
                </ToggleGroupItem>
                <ToggleGroupItem value="assigned" className="h-6 px-2 text-xs">
                  {msg("Assigned")}
                </ToggleGroupItem>
                <ToggleGroupItem value="reported" className="h-6 px-2 text-xs">
                  {msg("Reported")}
                </ToggleGroupItem>
                <ToggleGroupItem value="done" className="h-6 px-2 text-xs">
                  {msg("Done")}
                </ToggleGroupItem>
              </ToggleGroup>

              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant={selectedStatuses.length > 0 ? "secondary" : "outline"}
                    size="sm"
                    className="h-7 gap-1.5 px-2.5 text-xs font-normal"
                  >
                    <SlidersHorizontal className="size-3" />
                    {msg("Status")}
                    {selectedStatuses.length > 0 && (
                      <span className="rounded-full bg-primary/15 px-1.5 font-mono text-[10px] text-primary">
                        {selectedStatuses.length}
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[210px] p-1">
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
                    <p className="px-2 py-2 text-xs text-muted-foreground">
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
                          <Check className={cn("size-3.5", active ? "opacity-100" : "opacity-0")} />
                          <span className="truncate">{st}</span>
                        </button>
                      );
                    })
                  )}
                </PopoverContent>
              </Popover>

              <Button
                variant={currentSprint ? "secondary" : "outline"}
                size="sm"
                className="h-7 px-2.5 text-xs font-normal"
                onClick={() => setCurrentSprint((v) => !v)}
              >
                {msg("Current sprint")}
              </Button>
            </div>

            <div className="flex items-center gap-1.5">
              {viewMode === "list" && (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1.5 px-2.5 text-xs font-normal"
                    >
                      <Columns3 className="size-3.5" />
                      {msg("Columns")}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-[190px] p-1">
                    {JIRA_LIST_COLUMNS.filter((c) => !c.locked).map((col) => {
                      const checked = visibleColumns.has(col.id);
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => handleToggleColumn(col.id)}
                          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
                        >
                          <Check className={cn("size-3.5", checked ? "opacity-100" : "opacity-0")} />
                          <span>{msg(col.label)}</span>
                        </button>
                      );
                    })}
                  </PopoverContent>
                </Popover>
              )}

              <ToggleGroup
                type="single"
                size="sm"
                value={viewMode}
                onValueChange={(val) => {
                  if (val === "list" || val === "board") handleViewModeChange(val);
                }}
                className="rounded-md border border-border p-0.5"
              >
                <ToggleGroupItem value="list" aria-label={msg("List view")} className="h-6 px-2">
                  <List className="size-3.5" />
                </ToggleGroupItem>
                <ToggleGroupItem value="board" aria-label={msg("Board view")} className="h-6 px-2">
                  <Kanban className="size-3.5" />
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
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
              {(searchInput || selectedStatuses.length > 0 || currentSprint || filter !== "all") && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs"
                  onClick={() => {
                    setSearchInput("");
                    setSelectedStatuses([]);
                    setCurrentSprint(false);
                    setFilter("all");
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
              onRefresh={handleIssueMutated}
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
