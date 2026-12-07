import { msg, t } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SelectField } from "@/components/ui/select";
import { RailPage, RailPageHeader, RailPageFilters } from "../rail-page/RailPage";
import { Button } from "../../shared/ui/button";
import { getReviewPreferences, useReviewPreferences } from "./preferences";
import { TrackerFields } from "./TrackerFields";
import { JiraTasksView } from "./jira/JiraTasksView";
import { jiraApi } from "./jira/api";
import { JiraIcon } from "../settings/ui/integrations/JiraIcon";
import { useState, useEffect } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { ChevronLeft, ChevronRight, Search, ExternalLink, Github, Gitlab } from "lucide-react";
import { api } from "../../shared/api/client";
import {
  useProjectsStore,
  useProjectIds,
} from "../../entities/project/model/projects-store";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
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

function ProviderIcon({ provider }: { provider: string }) {
  if (provider === "GitHub") return <Github className="size-3.5" />;
  if (provider === "GitLab") return <Gitlab className="size-3.5" />;
  if (provider === "Jira") return <JiraIcon className="size-3.5" />;
  return <span className="text-[11px] font-medium">{provider}</span>;
}

export function Tasks() {
  const ids = [...useProjectIds(), "Jira"],
    projects = useProjectsStore((s) => s.byId);
  const [provider, choose] = useState(() => loadSavedProvider()),
    [repo, scope] = useState(""),
    [text, search] = useState(""),
    [state, status] = useState(""),
    [label, tag] = useState(""),
    [person, assign] = useState(""),
    [mine, todos] = useState(false),
    [page, paginate] = useState(1),
    [query, setQuery] = useState("");
  const [creating, create] = useState(false),
    [scroll, scrollRef] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(text.trim());
      paginate(1);
    }, 220);
    return () => clearTimeout(t);
  }, [text]);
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
  const targets = useJiraView
    ? []
    : available.filter(
        (s) => s.provider === activeProvider && (!repo || s.id === repo),
      );
  const [view, setView] = useState("");
  const views = useQuery({
    queryKey: ["task-views", provider],
    enabled: false,
    queryFn: () =>
      api<{ id: string; name: string }[]>("hosted/options", {
        projectId: "Jira",
        entityId: "filters",
      }),
  });
  const results = useQueries({
    queries: targets.map((s) => {
      const q =
        view && provider === "Jira"
          ? "jql:filter = " +
            view +
            (query ? " AND text ~ " + JSON.stringify(query) : "")
          : [query, mine && s.provider === "GitHub" ? "involves:@me" : ""]
              .filter(Boolean)
              .join(" ");
      return {
        queryKey: ["tasks", s.id, q, page],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          list(s.id, q, page, signal),
      };
    }),
  });
  const { refresh, refreshing } = useRefresh(() => Promise.all([...sources, ...results].map((query) => query.refetch())));
  const all = results.flatMap((r) => r.data ?? []),
    rows = all
      .filter(
        (t) =>
          (!state || state === t.state) &&
          (!person || t.assignees?.includes(person)) &&
          (!label || t.labels?.includes(label)),
      )
      .sort((a, b) => b.updated.localeCompare(a.updated));
  const error = [...results, ...sources].find((r) => r.error)?.error;
  const item = useTaskDialog((s) => s.item);
  function filter(
    name: string,
    value: string,
    set: (v: string) => void,
    values: string[],
  ) {
    return (
      <SelectField
        aria-label={msg(name)}
        value={value}
        onValueChange={(value) => {
          set(value);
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
  const sourceToggle = providerList.length > 1 ? (
    <ToggleGroup
      type="single"
      size="sm"
      aria-label={msg("Task sources")}
      value={activeProvider}
      className="shrink-0 rounded-md border border-border bg-muted/30 p-0.5"
      onValueChange={(value) => {
        if (!value) return;
        choose(value);
        saveSelectedProvider(value);
        scope("");
        setView("");
        paginate(1);
      }}
    >
      {providerList.map((src) => (
        <ToggleGroupItem
          key={src}
          value={src}
          aria-label={src}
          className="h-6 w-7 px-0"
        >
          <ProviderIcon provider={src} />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  ) : null;

  if (useJiraView) {
    return (
      <RailPage className="tasks-page">
        <JiraTasksView headerScope={sourceToggle} />
      </RailPage>
    );
  }

  return (
    <RailPage className="tasks-page">
      <RailPageHeader title={msg("Tasks")} scope={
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
                .map((s) => ({ value: s.id, label: projects[s.id]?.displayName ?? s.provider })),
            ]}
          />
        </>
      }>
        <Button aria-label={msg("Refresh")} size="icon-toolbar" variant="ghost"
          aria-busy={refreshing} disabled={refreshing} onClick={() => void refresh()}
        >
          <RefreshIcon busy={refreshing} size={14} />
        </Button>
        {targets.length > 0 && (
          <Button size="sm" onClick={() => create(true)}>{msg("New issue")}</Button>
        )}
      </RailPageHeader>

      <section className="task-filters">
        <label>
          <Search size={14} />
          <input
            aria-label={msg("Search tasks")}
            placeholder={msg("Search tasks…")}
            value={text}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {views.data && (
          <SelectField
            aria-label={msg("Saved views")}
            value={view}
            onValueChange={(value) => {
              setView(value);
              paginate(1);
            }}
            size="xs"
            options={[
              { value: "", label: msg("All views") },
              ...views.data.map((v) => ({ value: v.id, label: v.name })),
            ]}
          />
        )}
        {targets.some((t) => t.provider === "GitHub") && (
          <button
            aria-pressed={mine}
            onClick={() => {
              todos(!mine);
              paginate(1);
            }}
          >
            {msg("My Todos")}
          </button>
        )}
        <RailPageFilters count={[state, person, label].filter(Boolean).length}>
          {filter(
            "State",
            state,
            status,
            all.map((t) => t.state),
          )}
          {filter(
            "Assignee",
            person,
            assign,
            all.flatMap((t) => t.assignees ?? []),
          )}
          {filter(
            "Label",
            label,
            tag,
            all.flatMap((t) => t.labels ?? []),
          )}
        </RailPageFilters>
      </section>
      {error && <p role="alert">{String(error)}</p>}
      <div className="task-rows" ref={scrollRef}>
        {rows.length > 0 && <div className="task-grid task-columns">
          {[
            "Source",
            "ID",
            "Title / Context",
            "Type / State",
            "Checks",
            "Reviewers",
            "Assignees",
            "Updated",
            "Action",
          ].map((s) => (
            <b key={s}>{msg(s)}</b>
          ))}
        </div>}
        <VirtualizedList
          rows={rows}
          scrollElement={scroll}
          estimateRowHeightPx={46}
          getRowKey={(t) => t.url}
          renderRow={(t) => (
            <div
              key={t.url}
              className="task-grid task-row"
              onClick={() => openItem(t)}
            >
              <span>{t.provider}</span>
              <code>{t.id}</code>
              <button className="task-title">
                {t.title}
                <small>{t.labels?.join(" · ")}</small>
              </button>
              <span className="flex flex-wrap items-center gap-1">
                {t.kind}<span className="rounded-full border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">{t.state}</span>
              </span>
              <span>{t.checks?.toLowerCase() || "—"}</span>
              <span>{t.reviewers?.join(", ") || "—"}</span>
              <span>{t.assignees?.join(", ") || "—"}</span>
              <time>{t.updated.slice(0, 10)}</time>
              <button
                className="btn"
                onClick={(e) => {
                  e.stopPropagation();
                  start(t);
                }}
              >
                {msg("Start workspace")}
              </button>
            </div>
          )}
        />
        {!rows.length && (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">
            {[...results, ...sources].some((r) => r.isFetching)
              ? msg("Loading tasks…")
              : available.length
                ? msg("No matching tasks")
                : msg("Connect a task source in Settings or add a hosted repository.")}
          </p>
        )}
      </div>
      <nav aria-label={msg("Pagination")} className="flex items-center justify-center gap-1 border-t border-border/50 px-4 py-3">
        <button className="task-page-step" aria-label={msg("Previous page")} disabled={page === 1} onClick={() => paginate(page - 1)}>
          <ChevronLeft className="size-4" />{t("tasks.pagination.previous", "Previous")}</button>
        <span aria-current="page" aria-label={msg("Page ") + page} className="inline-flex size-8 items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground">{page}</span>
        <button className="task-page-step" aria-label={msg("Next page")} disabled={!results.some((r) => (r.data?.length ?? 0) >= 100)} onClick={() => paginate(page + 1)}>{t("tasks.pagination.next", "Next")}<ChevronRight className="size-4" />
        </button>
      </nav>
      {item && <Item item={item} />}
      {creating && (
        <Issue
          projects={targets.map((s) => ({
            id: s.id,
            name: projects[s.id]?.displayName ?? s.provider!,
          }))}
          close={() => create(false)}
          refresh={() => results.forEach((r) => void r.refetch())}
        />
      )}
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
            <ExternalLink size={14} />{msg("Open in browser")}</button>
          <button className="btn primary" onClick={() => start(item)}>{msg("Start workspace")}</button>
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
  const [id, project] = useState(projects[0]?.id),
    [title, name] = useState(""),
    [body, describe] = useState(""),
    [labels, label] = useState(""),
    [preview, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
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
        <label>{msg("Repository")}<SelectField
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
        <label>{msg("Title")}<input value={title} onChange={(e) => name(e.target.value)} />
        </label>
        {id !== "Jira" && (
          <label>{msg("Labels")}<input value={labels} onChange={(e) => label(e.target.value)} />
          </label>
        )}
        <button onClick={() => show(!preview)}>
          {preview ? msg("Edit description") : msg("Preview description")}
        </button>
        {preview ? (
          <Markdown>{body}</Markdown>
        ) : (
          <label>{msg("Description")}<textarea value={body} onChange={(e) => describe(e.target.value)} />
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
