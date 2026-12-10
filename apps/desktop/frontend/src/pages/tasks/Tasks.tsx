import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { ExternalLink, Plus } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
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
import { getReviewPreferences, useReviewPreferences } from "./preferences";
import { TrackerFields } from "./TrackerFields";
import { JiraTasksView } from "./jira/JiraTasksView";
import { jiraApi } from "./jira/api";
import { TaskSourceBar } from "./TaskSourceBar";
import { PaginationBar } from "./PaginationBar";
import { GitHubTaskList, type AttachedWorkspaceInfo } from "./GitHubTaskList";
import { GitLabTaskList } from "./GitLabTaskList";
import { api } from "../../shared/api/client";
import {
  useProjectsStore,
  useProjectIds,
} from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { openNewWorkspace } from "../../shared/commands/new-workspace";
import {
  openItem,
  useTaskDialog,
  list,
  source,
  browse,
  type Task,
} from "./data";
import "./tasks.css";

type GitHubTaskTab = "issues" | "prs";
type GitLabTaskTab = "issues" | "mrs" | "todos";

const start = (item: Task) => {
  useTaskDialog.setState({ item: null });
  openNewWorkspace(
    item.projectId === "Jira" ? "" : item.projectId,
    item.url,
    item.provider === "Jira"
      ? getReviewPreferences().jiraCasing === "uppercase"
        ? item.id.toUpperCase()
        : item.id.toLowerCase()
      : item.branch,
    [item.title, item.body].filter(Boolean).join("\n\n").slice(0, 16000),
  );
};

const PROVIDER_STORAGE_KEY = "hunklo.tasks.provider.v1";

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

function FilterChip({
  label,
  active,
  onSelect,
}: {
  label: string;
  active: boolean;
  onSelect: () => void;
}) {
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
  const ids = [...useProjectIds(), "Jira"];
  const projects = useProjectsStore((s) => s.byId);
  const workspacesById = useWorkspacesStore((s) => s.byId);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [provider, choose] = useState(() => loadSavedProvider());
  const [repo, scope] = useState("");
  const [githubTab, setGithubTab] = useState<GitHubTaskTab>("issues");
  const [gitlabTab, setGitlabTab] = useState<GitLabTaskTab>("issues");
  const [text, search] = useState("");
  const [state, status] = useState("");
  const [label, tag] = useState("");
  const [person, assign] = useState("");
  const [mine, todos] = useState(false);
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
        if (creating || item) return;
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
  const providerList = [...new Set(available.map((s) => s.provider!))].filter(
    (p) => p !== "Jira",
  );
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
  const targets = useJiraView
    ? []
    : available.filter(
        (s) => s.provider === activeProvider && (!repo || s.id === repo),
      );

  const results = useQueries({
    queries: targets.map((s) => {
      const q = [query, mine && s.provider === "GitHub" ? "involves:@me" : ""]
        .filter(Boolean)
        .join(" ");
      return {
        queryKey: ["tasks", s.id, q, page],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          list(s.id, q, page, signal),
      };
    }),
  });

  const { refresh, refreshing } = useRefresh(() =>
    Promise.all([...sources, ...results].map((q) => q.refetch())),
  );

  const all = results.flatMap((r) => r.data ?? []);
  const rows = useMemo(() => {
    return all
      .filter((t) => {
        if (activeProvider === "GitHub") {
          const isPR = t.kind === "PR";
          if (githubTab === "prs" && !isPR) return false;
          if (githubTab === "issues" && isPR) return false;
        } else if (activeProvider === "GitLab") {
          const isMR = t.kind === "MR" || t.kind === "PR";
          if (gitlabTab === "mrs" && !isMR) return false;
          if (gitlabTab === "issues" && isMR) return false;
        }
        return (
          (!state || state.toLowerCase() === t.state.toLowerCase()) &&
          (!person || t.assignees?.includes(person)) &&
          (!label || t.labels?.includes(label))
        );
      })
      .sort((a, b) => b.updated.localeCompare(a.updated));
  }, [all, activeProvider, githubTab, gitlabTab, state, person, label]);

  const error = [...results, ...sources].find((r) => r.error)?.error;
  const isLoading = [...results, ...sources].some((r) => r.isFetching);
  const hasNext = results.some((r) => (r.data?.length ?? 0) >= 100);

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
      const matchesBranch = Boolean(branchLower && ws.branch?.toLowerCase() === branchLower);
      if (matchesLinked || matchesBranch) {
        return { id: ws.id, label: ws.displayName || ws.branch || ws.path };
      }
    }
    return null;
  };

  const openWorkspace = (workspaceId: string) => {
    useRouterStore.getState().navigate({ screen: "workspaces", workspaceId });
  };

  function filterSelect(
    name: string,
    value: string,
    set: (v: string) => void,
    values: string[],
  ) {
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
          ...[...new Set(values)].map((v) => ({ value: v, label: v })),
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
        status("");
        assign("");
        tag("");
        todos(false);
        paginate(1);
      }}
    />
  );

  if (useJiraView) {
    return (
      <RailPage className="tasks-page">
        <JiraTasksView headerScope={sourceToggle} />
      </RailPage>
    );
  }

  const activeFilterCount = [state, person, label, mine ? "mine" : ""].filter(Boolean).length;

  return (
    <RailPage className="tasks-page">
      <RailPageHeader
        title={msg("Tasks")}
        scope={
          <>
            {sourceToggle}
            <SelectField
              aria-label={msg("Repository")}
              value={repo}
              onValueChange={(value) => {
                scope(value);
                paginate(1);
              }}
              size="xs"
              className="max-w-55 min-w-0"
              options={[
                { value: "", label: msg("All repositories") },
                ...available
                  .filter((s) => s.provider === activeProvider)
                  .map((s) => ({ value: s.id, label: projects[s.id]?.displayName ?? s.provider! })),
              ]}
            />
          </>
        }
      >
        <RailPageRefreshButton
          label={msg("Refresh")}
          busy={refreshing}
          onRefresh={() => void refresh()}
        />
        {targets.length > 0 ? (
          <RailPagePrimaryButton
            label={msg("New issue")}
            icon={<Plus className="size-3.5" />}
            onClick={() => create(true)}
          />
        ) : null}
      </RailPageHeader>

      <RailPageToolbar
        start={
          isGitLab ? (
            <RailPageViews
              label="GitLab"
              value={gitlabTab}
              onValueChange={(next) => {
                setGitlabTab(next);
                paginate(1);
              }}
              items={[
                { value: "issues", label: msg("Issues") },
                { value: "mrs", label: msg("MRs") },
                { value: "todos", label: msg("My Todos") },
              ]}
            />
          ) : (
            <RailPageViews
              label="GitHub"
              value={githubTab}
              onValueChange={(next) => {
                setGithubTab(next);
                paginate(1);
              }}
              items={[
                { value: "issues", label: msg("Issues") },
                { value: "prs", label: msg("PRs") },
              ]}
            />
          )
        }
        end={
          <>
            <Popover>
              <PopoverTrigger asChild>
                <RailPageFilterButton activeCount={activeFilterCount} />
              </PopoverTrigger>
              <PopoverContent align="end" className="grid w-64 gap-2.5 p-3 text-xs">
                {!isGitLab ? (
                  <div className="flex flex-wrap gap-1.5">
                    <FilterChip
                      label={msg("All")}
                      active={!state && !mine}
                      onSelect={() => {
                        status("");
                        todos(false);
                        paginate(1);
                      }}
                    />
                    <FilterChip
                      label={msg("Open")}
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
                    <FilterChip
                      label={msg("My Todos")}
                      active={mine}
                      onSelect={() => {
                        todos(!mine);
                        paginate(1);
                      }}
                    />
                  </div>
                ) : null}
                {filterSelect(
                  "State",
                  state,
                  status,
                  all.map((t) => t.state),
                )}
                {filterSelect(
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
              </PopoverContent>
            </Popover>

            <RailPageSearchInput
              inputRef={searchInputRef}
              value={text}
              onChange={search}
              onClear={() => search("")}
              placeholder={msg("Search tasks…")}
              ariaLabel={msg("Search tasks")}
            />
          </>
        }
      />

      <RailPageBody>
        {isGitLab ? (
          <GitLabTaskList
            rows={rows}
            loading={isLoading}
            error={error}
            hasSources={available.length > 0}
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
            hasSources={available.length > 0}
            multiRepo={targets.length > 1}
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
          disabled={isLoading}
          onPageChange={paginate}
        />
      </RailPageBody>

      {item ? <Item item={item} /> : null}
      {creating ? (
        <Issue
          projects={targets.map((s) => ({
            id: s.id,
            name: projects[s.id]?.displayName ?? s.provider!,
          }))}
          close={() => create(false)}
          refresh={() => results.forEach((r) => void r.refetch())}
        />
      ) : null}
    </RailPage>
  );
}

function Item({ item }: { item: Task }) {
  const comments = useQuery({
    queryKey: ["task-comments", item.url],
    queryFn: () =>
      api<{ body: string; user?: { login: string } }[]>("hosted/comments", {
        projectId: item.projectId,
        action: item.kind,
        id: String(item.number || item.id),
      }),
  });
  return (
    <Dialog open onOpenChange={() => useTaskDialog.setState({ item: null })}>
      <DialogContent className="task-dialog">
        <small>
          {item.provider} {item.id} · {item.state}
        </small>
        <DialogTitle>{item.title}</DialogTitle>
        <article>
          <Markdown>{item.body}</Markdown>
        </article>
        <h3>{msg("Comments")}</h3>
        {comments.error && <p role="alert">{String(comments.error)}</p>}
        {comments.data?.map((c, i) => (
          <section key={i}>
            <b>{c.user?.login}</b>
            <Markdown>{c.body}</Markdown>
          </section>
        ))}
        <footer>
          <button className="btn" onClick={() => void browse(item.url)}>
            <ExternalLink size={14} />
            {msg("Open in browser")}
          </button>
          <button className="btn primary" onClick={() => start(item)}>
            {msg("Start workspace")}
          </button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function Issue({
  projects,
  close,
  refresh,
}: {
  projects: { id: string; name: string }[];
  close: () => void;
  refresh: () => void;
}) {
  const [fields, setFields] = useState<Record<string, unknown>>({});
  const [id, project] = useState(projects[0]?.id);
  const [title, name] = useState("");
  const [body, describe] = useState("");
  const [labels, label] = useState("");
  const [preview, show] = useState(false);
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
      fail(String(e));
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
        <DialogTitle>{msg("New issue")}</DialogTitle>
        <label>
          {msg("Repository")}
          <SelectField
            value={id}
            onValueChange={project}
            aria-label={msg("Repository")}
            size="xs"
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
          />
        </label>
        {id === "Jira" && (
          <TrackerFields key={id} provider={id} change={setFields} />
        )}
        <label>
          {msg("Title")}
          <input value={title} onChange={(e) => name(e.target.value)} />
        </label>
        {id !== "Jira" && (
          <label>
            {msg("Labels")}
            <input value={labels} onChange={(e) => label(e.target.value)} />
          </label>
        )}
        <button onClick={() => show(!preview)}>
          {preview ? msg("Edit description") : msg("Preview description")}
        </button>
        {preview ? (
          <Markdown>{body}</Markdown>
        ) : (
          <label>
            {msg("Description")}
            <textarea value={body} onChange={(e) => describe(e.target.value)} />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button
            className="btn primary"
            disabled={
              !title.trim() ||
              busy ||
              (id === "Jira" && (!fields.project || !fields.issuetype))
            }
            onClick={() => void save()}
          >
            {msg("Create issue")}
          </button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
