import { TasksWindowButton } from "./TasksWindowButton";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { TaskDescription } from "./TaskDescription";
import { Input } from "../../shared/ui/input";
import { IssueDialog } from "./IssueDialog";
import { Plus, MessagesSquare, UserRoundCheck } from "lucide-react";
import { msg, t } from "../../shared/i18n/use-translate";
import { Hint } from "../../shared/ui/Hint";
import { useRefresh } from "@/components/ui/refresh-icon";
import { SelectField } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  RailPage,
  RailPageBody,
  RailPageFilterButton,
  RailPageHeader,
  RailPagePrimaryButton,
  RailPageRefreshButton,
  RailPageSearchInput,
  RailPageToolbar,
  RailPageViews,
} from "../rail-page/RailPage";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { useReviewPreferences } from "./preferences";
import { TrackerFields } from "./TrackerFields";
import { JiraTasksView } from "./jira/JiraTasksView";
import { jiraApi } from "./jira/api";
import { TaskSourceBar } from "./TaskSourceBar";
import { PaginationBar } from "./PaginationBar";
import { GitHubTaskList, type AttachedWorkspaceInfo } from "./GitHubTaskList";
import { GitLabTaskList } from "./GitLabTaskList";
import { api } from "../../shared/api/client";
import { useProjectsStore, useProjectIds } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { LinkedJiraIssue } from "./LinkedJiraIssue";
import { openItem, startTaskWorkspace as start, useTaskDialog, source, browse, type Task } from "./data";
import { HostedAccounts, useHostedAccounts } from "./HostedAccounts";
import { TaskEmpty } from "./TaskEmpty";
import { formatHostedError } from "./hosted-error";
import { Button } from "../../shared/ui/button";
import { ReviewInbox, useReviewQueue } from "./ReviewInbox";
import "./tasks.css";

type GitHubTaskTab = "issues" | "prs";
type GitLabTaskTab = "issues" | "mrs";

const PROVIDER_STORAGE_KEY = "soviff.tasks.provider.v1";

function loadSavedProvider(): string {
  try {
    return localStorage.getItem(PROVIDER_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveSelectedProvider(provider: string) {
  try {
    localStorage.setItem(PROVIDER_STORAGE_KEY, provider);
  } catch {
    return;
  }
}

function FilterChip({ label, active, onSelect }: { label: string; active: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      className={cn(
        "rounded-md border px-2 py-1 text-xs font-medium transition",
        active
          ? "border-border/50 bg-foreground/90 text-background shadow-xs"
          : "border-border/60 bg-background text-foreground hover:bg-muted/60",
      )}
    >
      {label}
    </button>
  );
}

export function Tasks() {
  const accounts = useHostedAccounts();
  if (accounts.isPending)
    return (
      <RailPage>
        <RailPageHeader title={msg("Tasks")}>{null}</RailPageHeader>
      </RailPage>
    );
  if (accounts.error)
    return (
      <RailPage>
        <RailPageHeader title={msg("Tasks")}>{null}</RailPageHeader>
        <TaskEmpty
          kind="error"
          title={msg("Could not load accounts")}
          description={String(accounts.error)}
          action={msg("Retry")}
          onAction={() => void accounts.refetch()}
        />
      </RailPage>
    );
  return (
    <TasksView
      key={JSON.stringify(accounts.data?.active)}
      accountsWithTokens={accounts.data?.accounts.map((a) => a.provider) ?? []}
      active={accounts.data?.active ?? {}}
    />
  );
}
function TasksView({
  active,
  accountsWithTokens,
}: {
  active: Record<string, string>;
  accountsWithTokens: string[];
}) {
  const ids = useProjectIds();
  const client = useQueryClient();
  const projects = useProjectsStore((s) => s.byId);
  const workspacesById = useWorkspacesStore((s) => s.byId);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [linked, link] = useState("");
  const [provider, choose] = useState(() => loadSavedProvider());
  const [queue, setQueue] = useState("");
  const [only, setOnly] = useState(false);
  const [repo, scope] = useState("");
  const [githubTab, setGithubTab] = useState<GitHubTaskTab>("prs");
  const [gitlabTab, setGitlabTab] = useState<GitLabTaskTab>("mrs");
  const [text, search] = useState("");
  const [state, status] = useState("");
  const [label, tag] = useState("");
  const [person, assign] = useState("");
  const [mine, setMine] = useState(false);
  const [page, paginate] = useState(1);
  const [query, setQuery] = useState("");
  const [creating, create] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(text.trim());
      paginate(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [text]);

  const item = useTaskDialog((s) => s.item);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        if (creating || item || !searchInputRef.current || document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [creating, item]);

  const sources = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["hosted-source", id],
      queryFn: ({ signal }: { signal: AbortSignal }) => source(id, signal),
      staleTime: 60000,
    })),
  });
  const jiraStatusQuery = useQuery({
    queryKey: ["jira-connection-status"],
    staleTime: 30_000,
    queryFn: ({ signal }) => jiraApi.status(signal),
  });
  const jiraConnected = jiraStatusQuery.data?.connected ?? false;
  const enabled = useReviewPreferences().sources;
  const available = ids
    .map((id, i) => ({ id, provider: sources[i].data }))
    .filter((s) => s.provider && enabled[s.provider] !== false);
  const providerList = [...new Set(available.map((s) => s.provider!))].filter((p) => p !== "Jira");
  for (const name of ["GitLab", "GitHub"])
    if (
      (active[name] || accountsWithTokens.includes(name)) &&
      enabled[name] !== false &&
      !providerList.includes(name)
    )
      providerList.push(name);
  providerList.sort();
  if (enabled["Jira"] !== false) {
    providerList.push("Jira");
  }
  const activeProvider =
    provider && providerList.includes(provider)
      ? provider
      : jiraConnected && providerList.includes("Jira")
        ? "Jira"
        : (providerList[0] ?? "Jira");
  const useJiraView = activeProvider === "Jira";
  const isGitLab = activeProvider === "GitLab";
  useEffect(() => {
    if (
      repo &&
      !sources.some((q) => q.isPending) &&
      !available.some((s) => s.id === repo && s.provider === activeProvider)
    ) {
      scope("");
      paginate(1);
    }
  }, [repo, sources, available, activeProvider]);
  const targets = useJiraView
    ? []
    : available.filter((s) => s.provider === activeProvider && (!repo || s.id === repo));

  const inbox = !useJiraView && (isGitLab ? gitlabTab === "mrs" : githubTab === "prs");
  const reviewScope = queue || (isGitLab ? "assigned" : "review");
  const accountId = active[activeProvider] ?? "";
  const reviews = useReviewQueue(inbox, activeProvider, accountId, repo, query, reviewScope, page);
  const globalIssues = !repo && !!accountId;
  const results = useQueries({
    queries: (inbox || useJiraView ? [] : globalIssues ? [""] : targets.map((s) => s.id)).map((projectId) => {
      const params = {
        provider: activeProvider,
        account: { siteId: accountId },
        projectId,
        action: mine ? "assigned" : "all",
        issueFilter: { state: state || "all", assignee: person, label },
        offset: page,
        query,
      };
      return {
        queryKey: ["tasks", params],
        queryFn: ({ signal }: { signal: AbortSignal }) => api<Task[]>("hosted/inbox/issues", params, signal),
        retry: false,
      };
    }),
  });
  const { refresh, refreshing } = useRefresh(() =>
    Promise.all([
      ...sources.map((q) => q.refetch()),
      client.invalidateQueries({ queryKey: [inbox ? "review-inbox" : "tasks"] }),
    ]),
  );
  const all = results.flatMap((r) => r.data ?? []);
  const rows = [...all].sort((a, b) => b.updated.localeCompare(a.updated));
  const loadError =
    results.find((r) => r.error)?.error ?? (!results.length && sources.find((r) => r.error)?.error);
  const error = loadError ? formatHostedError(activeProvider, loadError) : undefined;
  const isLoading = results.some((r) => r.isPending) || (!results.length && sources.some((r) => r.isPending));
  const hasNext = inbox
    ? (reviews.data?.length ?? 0) >= 30
    : results.some((r) => (r.data?.length ?? 0) >= 30);

  function resetFilters() {
    search("");
    setQuery("");
    status("");
    assign("");
    tag("");
    setMine(false);
    setOnly(false);
    paginate(1);
  }
  function changeQueue(value: string) {
    setQueue(value);
    setOnly(false);
    paginate(1);
  }
  function changeRepository(value: string) {
    scope(value);
    assign("");
    tag("");
    paginate(1);
  }

  const repoNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, proj] of Object.entries(projects)) {
      map[id] = proj.displayName;
    }
    return map;
  }, [projects]);

  const workspaces = useMemo(() => Object.values(workspacesById), [workspacesById]);

  const getAttachedWorkspace = (task: Task): AttachedWorkspaceInfo | null => {
    const urlLower = (task.url || "").toLowerCase();
    const branchLower = (task.branch || "").toLowerCase();
    for (const ws of workspaces) {
      if (ws.isArchived) continue;
      if (task.projectId && ws.projectId !== task.projectId) continue;
      const matchesLinked = ws.linkedItems?.some(
        (linked) => urlLower && linked.url?.toLowerCase() === urlLower,
      );
      const matchesBranch = Boolean(
        task.projectId && branchLower && ws.branch?.toLowerCase() === branchLower,
      );
      if (matchesLinked || matchesBranch) {
        return { id: ws.id, label: ws.displayName || ws.branch || ws.path };
      }
    }
    return null;
  };

  const openWorkspace = (workspaceId: string) => {
    useRouterStore.getState().navigate({ screen: "workspaces", workspaceId });
  };

  function filterSelect(name: string, value: string, set: (v: string) => void, values: string[]) {
    return (
      <SelectField
        aria-label={msg(name)}
        value={value}
        onValueChange={(next) => {
          set(next);
          paginate(1);
        }}
        size="xs"
        options={[
          { value: "", label: msg(name) },
          ...[...new Set([...values, value].filter(Boolean))].map((v) => ({ value: v, label: v })),
        ]}
      />
    );
  }

  const sourceToggle = (
    <TaskSourceBar
      providers={providerList}
      activeProvider={activeProvider}
      onSelect={(value) => {
        choose(value);
        saveSelectedProvider(value);
        scope("");
        resetFilters();
        setQueue("");
      }}
    />
  );

  if (
    (sources.some((q) => q.isPending) && !providerList.includes(provider)) ||
    (!provider && jiraStatusQuery.isPending)
  ) {
    return (
      <RailPage>
        <RailPageHeader title={msg("Tasks")}>{null}</RailPageHeader>
      </RailPage>
    );
  }
  if (!providerList.length) {
    return (
      <RailPage>
        <RailPageHeader title={msg("Tasks")}>{null}</RailPageHeader>
        <TaskEmpty
          kind="issues"
          title={msg("No task sources connected")}
          description={msg("Connect a task source in Settings or add a hosted repository.")}
          action={msg("Settings")}
          onAction={() =>
            useRouterStore.getState().navigate({ screen: "settings", settingsSection: "integrations" })
          }
        />
      </RailPage>
    );
  }
  const issueDialog = item && (
    <IssueDialog
      key={item.url}
      item={item}
      workspace={getAttachedWorkspace(item)}
      openWorkspace={openWorkspace}
    />
  );

  if (useJiraView) {
    return (
      <RailPage className="tasks-page">
        <JiraTasksView
          activeSite={jiraStatusQuery.data?.activeSiteId}
          key={jiraStatusQuery.data?.activeSiteId}
          headerScope={sourceToggle}
        />
        {issueDialog}
      </RailPage>
    );
  }

  const searchLabel = inbox
    ? isGitLab ? msg("Search MR") : msg("Search PR")
    : msg("Search Issues");
  const activeFilterCount = [state, person, label].filter(Boolean).length;
  const filtered = !!query || activeFilterCount > 0 || page > 1;
  function emptyIssueAction() {
    if (filtered || mine) return { action: msg("Reset filters"), onAction: resetFilters };
    if (repo) return { action: msg("All repositories"), onAction: () => changeRepository("") };
    if (targets.length) return { action: t("tasks.hosted.new", "New issue"), onAction: () => create(true) };
    return { action: msg("Refresh"), onAction: () => void refresh() };
  }

  return (
    <RailPage className="tasks-page">
      <RailPageHeader
        title={msg("Tasks")}
        scope={
          <>
            {sourceToggle}
            <HostedAccounts key={activeProvider} provider={activeProvider} />
            {available.some((s) => s.provider === activeProvider) && (
              <SelectField
                aria-label={msg("Repository")}
                value={repo}
                onValueChange={changeRepository}
                size="xs"
                className="max-w-55 min-w-0"
                options={[
                  { value: "", label: msg("All repositories") },
                  ...available
                    .filter((s) => s.provider === activeProvider)
                    .map((s) => ({ value: s.id, label: projects[s.id]?.displayName ?? s.provider! })),
                ]}
              />
            )}
          </>
        }
      >
        {targets.length > 0 ? (
          <RailPagePrimaryButton
            label={t("tasks.hosted.new", "New issue")}
            icon={<Plus className="size-3.5" />}
            onClick={() => create(true)}
          />
        ) : null}
        <TasksWindowButton />
        <RailPageRefreshButton
          label={msg("Refresh")}
          busy={refreshing}
          onRefresh={() => {
            void refresh();
          }}
        />
      </RailPageHeader>

      <RailPageToolbar
        className="hosted-toolbar"
        start={
          <RailPageViews
            label={activeProvider}
            value={isGitLab ? gitlabTab : githubTab}
            onValueChange={(next) => {
              if (isGitLab) setGitlabTab(next === "issues" ? "issues" : "mrs");
              else setGithubTab(next === "issues" ? "issues" : "prs");
              paginate(1);
            }}
            items={[
              { value: "issues", label: msg("Issues") },
              isGitLab ? { value: "mrs", label: msg("MR") } : { value: "prs", label: msg("PR") },
            ]}
          />
        }
        end={
          <>
            {inbox ? (
              <>
                <SelectField
                  size="xs"
                  aria-label={msg("Review queue")}
                  value={reviewScope}
                  onValueChange={changeQueue}
                  options={[
                    { value: "assigned", label: msg("Assigned to me") },
                    { value: "review", label: msg("Review requested") },
                    { value: "author", label: msg("Created by me") },
                    { value: "all", label: !isGitLab && !repo ? msg("Involving me") : msg("All") },
                  ]}
                />
                {(only || reviews.data?.some((x) => x.openThreads != null)) && (
                  <Button
                    size="toolbar"
                    variant={only ? "secondary" : "outline"}
                    aria-label={msg("Open threads")}
                    aria-pressed={only}
                    onClick={() => {
                      setOnly(!only);
                      paginate(1);
                    }}
                  >
                    <MessagesSquare className="size-3.5" />
                    <span className="hidden @4xl/rail-page:inline">{msg("Open threads")}</span>
                  </Button>
                )}
              </>
            ) : (
              <>
                <Hint label={msg("Assigned to me")}>
                  <Button
                    size="toolbar"
                    variant={mine ? "secondary" : "outline"}
                    aria-pressed={mine}
                    aria-label={msg("Assigned to me")}
                    onClick={() => {
                      assign("");
                      setMine(!mine);
                      paginate(1);
                    }}
                  >
                    <UserRoundCheck className="size-3.5" />
                    <span className="@max-[32rem]/rail-page:hidden">{msg("Assigned to me")}</span>
                  </Button>
                </Hint>
                <Popover>
                  <PopoverTrigger asChild>
                    <RailPageFilterButton activeCount={activeFilterCount} />
                  </PopoverTrigger>
                  <PopoverContent align="end" className="grid w-64 gap-2.5 p-3 text-xs">
                    <div className="flex flex-wrap gap-1.5">
                      <FilterChip
                        label={msg("All")}
                        active={!state}
                        onSelect={() => {
                          status("");
                          paginate(1);
                        }}
                      />
                      <FilterChip
                        label={t("tasks.filter.open", "Open")}
                        active={state.toLowerCase() === "open"}
                        onSelect={() => {
                          status(state.toLowerCase() === "open" ? "" : "open");
                          paginate(1);
                        }}
                      />
                      <FilterChip
                        label={msg("Closed")}
                        active={state.toLowerCase() === "closed"}
                        onSelect={() => {
                          status(state.toLowerCase() === "closed" ? "" : "closed");
                          paginate(1);
                        }}
                      />
                    </div>
                    {!mine &&
                      filterSelect(
                        "Assignee",
                        person,
                        assign,
                        all.flatMap((t) => t.assignees ?? []),
                      )}
                    {filterSelect(
                      "Label",
                      label,
                      tag,
                      all.flatMap((t) => t.labels ?? []),
                    )}
                    {activeFilterCount > 0 && (
                      <Button variant="ghost" size="sm" onClick={resetFilters}>
                        {msg("Reset filters")}
                      </Button>
                    )}
                  </PopoverContent>
                </Popover>
              </>
            )}

            <RailPageSearchInput
              inputRef={searchInputRef}
              value={text}
              onChange={search}
              onClear={() => search("")}
              placeholder={searchLabel + "…"}
              ariaLabel={searchLabel}
            />
          </>
        }
      />

      <RailPageBody>
        {inbox ? (
          <ReviewInbox
            openJira={jiraConnected ? link : undefined}
            key={[activeProvider, repo, query, reviewScope, page].join(":")}
            query={reviews}
            only={only}
            filtered={!!query || !!repo || page > 1}
            scope={reviewScope}
            clear={() => {
              if (!query && !only && page === 1) scope("");
              resetFilters();
            }}
            broaden={() => changeQueue(reviewScope === "author" ? "review" : "author")}
            provider={activeProvider}
            accountId={active[activeProvider] ?? ""}
            start={start}
            attached={getAttachedWorkspace}
            openWorkspace={openWorkspace}
          />
        ) : !isLoading && !rows.length && error ? (
          <TaskEmpty
            kind="error"
            title={msg("Could not load issues")}
            description={error}
            action={msg("Retry")}
            onAction={() => void refresh()}
          />
        ) : !isLoading && !rows.length ? (
          <TaskEmpty
            kind={filtered ? "search" : "issues"}
            title={
              filtered
                ? msg("No matching issues")
                : mine
                  ? msg("No issues assigned to you")
                  : msg("No issues here yet")
            }
            description={
              filtered
                ? msg("Try adjusting your search or filters.")
                : mine
                  ? msg("Issues assigned to you will appear here.")
                  : globalIssues && !isGitLab
                    ? msg("Issues you’re involved in will appear here.")
                    : msg("Issues from the selected repositories will appear here.")
            }
            {...emptyIssueAction()}
          />
        ) : isGitLab ? (
          <GitLabTaskList
            rows={rows}
            loading={isLoading}
            error={error}
            onOpenItem={openItem}
            onStartWorkspace={start}
            onOpenExternal={(url) => void browse(url)}
          />
        ) : (
          <GitHubTaskList
            rows={rows}
            mode={githubTab}
            loading={isLoading}
            error={error}
            multiRepo={globalIssues || targets.length > 1}
            repoNameById={repoNameById}
            getAttachedWorkspace={getAttachedWorkspace}
            onOpenItem={openItem}
            onOpenWorkspace={openWorkspace}
            onStartWorkspace={start}
            onOpenExternal={(url) => void browse(url)}
          />
        )}
        <PaginationBar
          page={page}
          hasNext={hasNext}
          disabled={inbox ? reviews.isFetching : isLoading}
          onPageChange={paginate}
        />
      </RailPageBody>

      {linked && jiraStatusQuery.data?.activeSiteId && (
        <LinkedJiraIssue
          issueKey={linked}
          siteId={jiraStatusQuery.data.activeSiteId}
          close={() => link("")}
        />
      )}
      {issueDialog}
      {creating ? (
        <Issue
          provider={activeProvider}
          projects={targets.map((s) => ({
            id: s.id,
            name: projects[s.id]?.displayName ?? s.provider!,
          }))}
          close={() => create(false)}
          refresh={() => {
            resetFilters();
            if (isGitLab) setGitlabTab("issues");
            else setGithubTab("issues");
            void client.invalidateQueries({ queryKey: ["tasks"] });
          }}
        />
      ) : null}
    </RailPage>
  );
}

function Issue({
  provider,
  projects,
  close,
  refresh,
}: {
  provider: string;
  projects: { id: string; name: string }[];
  close: () => void;
  refresh: () => void;
}) {
  const [fields, setFields] = useState<Record<string, unknown>>({});
  const [id, project] = useState(projects[0]?.id);
  const [title, name] = useState("");
  const [body, describe] = useState("");
  const [labels, label] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");

  async function save() {
    wait(true);
    try {
      await api("hosted/create-issue", {
        projectId: id,
        title,
        text: body,
        trackerFields: fields,
        ids: labels
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      refresh();
      close();
    } catch (e) {
      fail(formatHostedError(provider, e));
    } finally {
      wait(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent className="task-dialog">
        <DialogTitle>{t("tasks.hosted.new", "New issue")}</DialogTitle>
        <label>
          {msg("Repository")}
          <SelectField
            value={id}
            className="w-full"
            onValueChange={project}
            aria-label={msg("Repository")}
            size="xs"
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
          />
        </label>
        {id === "Jira" && <TrackerFields key={id} provider={id} change={setFields} />}
        <label>
          {msg("Title")}
          <Input value={title} onChange={(e) => name(e.target.value)} />
        </label>
        {id !== "Jira" && (
          <label>
            {msg("Labels")}
            <Input value={labels} onChange={(e) => label(e.target.value)} />
          </label>
        )}
        <TaskDescription value={body} change={describe} />
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <footer>
          <Button size="sm" variant="ghost" disabled={busy} onClick={close}>
            {msg("Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={!title.trim() || busy || (id === "Jira" && (!fields.project || !fields.issuetype))}
            onClick={() => void save()}
          >
            {t("tasks.hosted.new", "Create issue")}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
