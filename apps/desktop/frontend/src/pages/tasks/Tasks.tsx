import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Plus, UserRoundCheck } from "lucide-react";
import type { Space } from "../../entities/session/model/generated";
import { useProjectsStore, useProjectIds } from "../../entities/project/model/projects-store";
import { pausedAccount, projectSpaceId, spaceAccount, spaceConnected, spaceName, useActiveSpace, useSpaces } from "../../entities/space/model/spaces";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { reportAccount, services, useConnections, useRejected, type Service } from "../../features/spaces/connections";
import { switchService } from "../../features/spaces/connect-account";
import { openSpaceDialog } from "../../features/spaces/space-dialogs";
import { SpaceConnection } from "../../features/spaces/SpaceConnection";
import { mergeWorkspaceBranch } from "../../features/new-workspace/linked-source";
import { reportError } from "../../shared/api/activity";
import { api } from "../../shared/api/client";
import { msg, t } from "../../shared/i18n/use-translate";
import { isTaskSource, underlyingRoute, useRouterStore } from "../../shared/router/hash-router";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Field } from "../../shared/ui/field";
import { Hint } from "../../shared/ui/Hint";
import { Input } from "../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { SkeletonRows } from "../../shared/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/toggle-group";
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
} from "../rail-page/RailPage";
import { browse, openItem, openTaskWorkspace as openWorkspace, source, startTaskWorkspace as start, useTaskDialog, type Task } from "./data";
import { GitHubTaskList, type AttachedWorkspaceInfo } from "./GitHubTaskList";
import { GitLabMergeRequests } from "./gitlab/GitLabMergeRequests";
import { GitLabMedia } from "./gitlab/media";
import { reviewWords } from "./gitlab/words";
import { GitLabTaskList } from "./GitLabTaskList";
import { formatHostedError } from "./hosted-error";
import { IssueDialog } from "./IssueDialog";
import { JiraTasksView } from "./jira/JiraTasksView";
import { LinkedJiraIssue } from "./LinkedJiraIssue";
import { ReviewDialog } from "./LinkedReview";
import { PaginationBar } from "./PaginationBar";
import { TaskDescription } from "./TaskDescription";
import { TaskEmpty } from "./TaskEmpty";
import { TrackerFields } from "./TrackerFields";
import "./tasks.css";

const providerKey = "soviff.tasks.provider.v1";
const wholeAccount = "account";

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

function ServiceEmpty({ service, retry, children }: { service: Service; retry?: () => void; children: React.ReactNode }) {
  return (
    <RailPage className="tasks-page">
      <RailPageHeader title={service} scope={<SpaceConnection service={service} />}>
        {retry && <RailPageRefreshButton label={msg("Refresh")} busy={false} onRefresh={retry} />}
      </RailPageHeader>
      {children}
    </RailPage>
  );
}

export function Tasks() {
  const client = useQueryClient();
  const route = useRouterStore(underlyingRoute);
  const space = useActiveSpace();
  const target = route.screen === "tasks" ? route.source : undefined;
  const saved = localStorage.getItem(providerKey);
  const service =
    target ??
    (isTaskSource(saved) && spaceConnected(space, saved) ? saved : undefined) ??
    services.find((name) => spaceConnected(space, name)) ??
    "Jira";
  const connection = useConnections().of(space, service);
  const rejected = useRejected(space, service);
  useEffect(() => {
    if (!space) return;
    const { route, navigate } = useRouterStore.getState();
    if (route.screen === "tasks" && route.source !== service) navigate({ screen: "tasks", source: service }, { replace: true });
    localStorage.setItem(providerKey, service);
  }, [service, space]);
  if (!space)
    return (
      <RailPage className="tasks-page">
        <RailPageHeader title={service}>{null}</RailPageHeader>
        <SkeletonRows rows={10} detail trailing className="px-(--rail-page-gutter) py-2" />
      </RailPage>
    );
  if (!spaceConnected(space, service))
    return (
      <ServiceEmpty service={service}>
        <TaskEmpty
          kind={service === "Jira" ? "issues" : "reviews"}
          {...(pausedAccount(space, service)
            ? {
                title: msg("{{provider}} is off in “{{space}}”", { provider: service, space: spaceName(space) }),
                description: msg("The account is saved. Other spaces are not affected."),
                action: msg("Turn on"),
                onAction: () => void switchService(client, space.id, service, true).catch(reportError),
              }
            : {
                title: msg("{{provider}} is not connected to “{{space}}”", { provider: service, space: spaceName(space) }),
                description: msg("Choose an account from another space or sign in with a new one."),
                action: msg("Connect {{provider}}", { provider: service }),
                onAction: () => openSpaceDialog({ kind: "connect", spaceId: space.id, service }),
              })}
        />
      </ServiceEmpty>
    );
  if (rejected && spaceAccount(space, service))
    return (
      <ServiceEmpty service={service} retry={() => reportAccount(service, spaceAccount(space, service), null)}>
        <TaskEmpty
          kind="error"
          title={msg("{{host}} did not accept the token", { host: connection?.host ?? service })}
          description={msg("The token may have expired. Update it for the space “{{space}}”. Projects and chats work as usual.", { space: spaceName(space) })}
          action={msg("Update token")}
          onAction={() => openSpaceDialog({ kind: "token", spaceId: space.id, service })}
        />
      </ServiceEmpty>
    );
  const accountId = spaceAccount(space, service);
  if (service === "Jira")
    return (
      <RailPage className="tasks-page">
        <JiraTasksView key={space.id + accountId} siteId={accountId} spaceId={space.id} />
      </RailPage>
    );
  return <HostedTasks key={[space.id, service, accountId].join()} space={space} provider={service} accountId={accountId} issues={route.screen === "tasks" && !!route.issues} />;
}

function HostedTasks({ space, provider, accountId, issues }: { space: Space; provider: "GitHub" | "GitLab"; accountId: string; issues: boolean }) {
  const allIds = useProjectIds();
  const client = useQueryClient();
  const projects = useProjectsStore((s) => s.byId);
  const spaces = useSpaces();
  const workspacesById = useWorkspacesStore((s) => s.byId);
  const ids = allIds.filter((id) => projects[id] && projectSpaceId(projects[id], spaces) === space.id);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scopeKey = "soviff.tasks.repository." + space.id + "." + provider;
  const [linked, link] = useState("");
  const [chosen, choose] = useState(() => localStorage.getItem(scopeKey) ?? "");
  const [text, search] = useState("");
  const [query, setQuery] = useState("");
  const [state, status] = useState("");
  const [label, tag] = useState("");
  const [person, assign] = useState("");
  const [mine, setMine] = useState(false);
  const [page, paginate] = useState(1);
  const [creating, create] = useState(false);
  const item = useTaskDialog((s) => s.item);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(text.trim());
      paginate(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        if (e.target instanceof Element && e.target.closest(".task-agent-panel")) return;
        if (creating || item || !searchInputRef.current || document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        searchInputRef.current.focus();
        searchInputRef.current.select();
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
  const sourcesPending = sources.some((q) => q.isPending);
  const available = ids.filter((_, i) => sources[i]?.data === provider);
  const repo = available.includes(chosen) ? chosen : "";
  const everything = !repo && (chosen === wholeAccount || !available.length);
  const targets = repo ? [repo] : available;
  const projectIds = repo || everything ? undefined : available;
  const jiraSite = spaceAccount(space, "Jira");
  const openJira = jiraSite ? link : undefined;

  const results = useQueries({
    queries: (!issues || sourcesPending ? [] : [repo]).map((projectId) => {
      const params = {
        provider,
        spaceId: space.id,
        account: { siteId: accountId },
        projectId,
        projectIds,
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
  const issueResult = results.at(0);
  useEffect(() => {
    if (issueResult && !issueResult.isPending) reportAccount(provider, accountId, issueResult.error, issueResult.error ? issueResult.errorUpdatedAt : issueResult.dataUpdatedAt);
  }, [issueResult?.isPending, issueResult?.error, issueResult?.errorUpdatedAt, issueResult?.dataUpdatedAt, provider, accountId]);
  const { refresh, refreshing } = useRefresh(() =>
    Promise.all([
      ...sources.map((q) => q.refetch()),
      client.invalidateQueries({ queryKey: [issues ? "tasks" : "review-inbox"] }),
    ]),
  );
  const loaded = [...(issueResult?.data ?? [])].sort((a, b) => b.updated.localeCompare(a.updated));
  const error = issueResult?.error ? formatHostedError(provider, issueResult.error) : undefined;
  const isLoading = !issueResult || issueResult.isPending;
  const lastIssues = useRef<Task[]>([]);
  useEffect(() => {
    if (issues && !isLoading) lastIssues.current = loaded;
  });
  const stale = isLoading && lastIssues.current.length > 0;
  const rows = stale ? lastIssues.current : loaded;

  function resetFilters() {
    search("");
    setQuery("");
    status("");
    assign("");
    tag("");
    setMine(false);
    paginate(1);
  }
  function changeRepository(value: string) {
    choose(value);
    localStorage.setItem(scopeKey, value);
    assign("");
    tag("");
    paginate(1);
  }

  const repoNameById = useMemo(
    () => Object.fromEntries(Object.entries(projects).map(([id, project]) => [id, project.displayName])),
    [projects],
  );
  const workspaces = useMemo(() => Object.values(workspacesById), [workspacesById]);
  const getAttachedWorkspace = (task: Task): AttachedWorkspaceInfo | null => {
    const project = projects[task.projectId];
    if (task.kind === "MR" || task.kind === "PR") {
      const branch = mergeWorkspaceBranch(task);
      if (!project || project.hiddenAt || project.pathUnavailable || !ids.includes(project.id)) return null;
      const match = workspaces.find((ws) => {
        if (ws.projectId !== project.id || ws.isArchived || ws.hiddenAt || ws.pathUnavailable) return false;
        if (branch) return ws.branch === branch;
        return !!task.url && (ws.review?.url === task.url || ws.linkedItems?.some((link) => link.url === task.url));
      });
      return match ? { id: match.id, label: match.displayName || match.branch || match.path } : null;
    }
    const url = (task.url || "").toLowerCase();
    const branch = (task.branch || "").toLowerCase();
    const match = workspaces.find((ws) =>
      !ws.isArchived && !ws.hiddenAt && ids.includes(ws.projectId) && (!task.projectId || ws.projectId === task.projectId) &&
      ((url && (ws.linkedItems?.some((linked) => linked.url?.toLowerCase() === url) || ws.review?.url.toLowerCase() === url)) ||
        (task.projectId && branch && ws.branch?.toLowerCase() === branch)));
    return match ? { id: match.id, label: match.displayName || match.branch || match.path } : null;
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

  const activeFilterCount = [state, person, label].filter(Boolean).length;
  const filtered = !!query || activeFilterCount > 0 || page > 1;
  function emptyIssueAction() {
    if (filtered || mine) return { action: msg("Reset filters"), onAction: resetFilters };
    if (repo) return { action: msg("All repositories"), onAction: () => changeRepository("") };
    if (targets.length) return { action: t("tasks.hosted.new", "New issue"), onAction: () => create(true) };
    return { action: msg("Refresh"), onAction: () => void refresh() };
  }
  const sourceError = !available.length && ids.length ? sources.find((q) => q.error)?.error : undefined;

  return (
    <GitLabMedia value={{ accountId, spaceId: space.id }}>
      <RailPage className="tasks-page">
        <RailPageHeader
          title={provider}
          scope={
            <>
              <SpaceConnection service={provider} />
              {available.length > 0 && (
                <SelectField
                  aria-label={msg("Repository")}
                  value={repo || (everything ? wholeAccount : "")}
                  onValueChange={changeRepository}
                  size="xs"
                  className="max-w-55 min-w-0"
                  contentClassName="w-max min-w-[max(8rem,var(--radix-select-trigger-width))]"
                  options={[
                    { value: "", label: msg("Projects of the space") },
                    { value: wholeAccount, label: msg("All repositories") },
                    ...available.map((id) => ({ value: id, label: projects[id]?.displayName ?? id })),
                  ]}
                />
              )}
            </>
          }
        >
          <ToggleGroup
            type="single"
            variant="outline"
            size="toolbar-compact"
            value={issues ? "issues" : "reviews"}
            aria-label={msg("Section")}
            onValueChange={(value) => {
              if (value) useRouterStore.getState().navigate({ screen: "tasks", source: provider, ...(value === "issues" && { issues: true }) });
            }}
          >
            <ToggleGroupItem value="reviews" aria-label={reviewWords(provider).reviews}>{provider === "GitLab" ? "MR" : "PR"}</ToggleGroupItem>
            <ToggleGroupItem value="issues">{msg("Issues")}</ToggleGroupItem>
          </ToggleGroup>
          {issues && targets.length > 0 && (
            <RailPagePrimaryButton label={t("tasks.hosted.new", "New issue")} icon={<Plus className="size-3.5" />} onClick={() => create(true)} />
          )}
          <RailPageRefreshButton label={msg("Refresh")} busy={refreshing} onRefresh={() => void refresh()} />
        </RailPageHeader>

        {issues && (
          <RailPageToolbar
            className="hosted-toolbar"
            start={<h2 className="self-center text-ui font-semibold">{msg("Issues")}</h2>}
            end={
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
                      {(["", "open", "closed"] as const).map((value) => (
                        <FilterChip
                          key={value}
                          label={value === "open" ? t("tasks.filter.open", "Open") : value ? msg("Closed") : msg("All")}
                          active={state === value}
                          onSelect={() => {
                            status(value);
                            paginate(1);
                          }}
                        />
                      ))}
                    </div>
                    {!mine && filterSelect("Assignee", person, assign, loaded.flatMap((t) => t.assignees ?? []))}
                    {filterSelect("Label", label, tag, loaded.flatMap((t) => t.labels ?? []))}
                    {activeFilterCount > 0 && <Button variant="ghost" size="sm" onClick={resetFilters}>{msg("Reset filters")}</Button>}
                  </PopoverContent>
                </Popover>
                <RailPageSearchInput
                  inputRef={searchInputRef}
                  value={text}
                  onChange={search}
                  onClear={() => search("")}
                  placeholder={msg("Search Issues") + "…"}
                  ariaLabel={msg("Search Issues")}
                />
              </>
            }
          />
        )}

        <RailPageBody>
          {sourcesPending ? (
            <SkeletonRows rows={8} detail trailing className="px-(--rail-page-gutter) py-2" />
          ) : sourceError ? (
            <TaskEmpty
              kind="error"
              title={msg("Could not load project repositories")}
              description={formatHostedError(provider, sourceError)}
              action={msg("Retry")}
              onAction={() => void refresh()}
            />
          ) : !issues ? (
            <GitLabMergeRequests
              key={repo + everything}
              provider={provider}
              spaceId={space.id}
              projectId={repo}
              projectIds={projectIds}
              createProjects={targets}
              accountId={accountId}
              openJira={openJira}
              start={start}
              attached={getAttachedWorkspace}
              openWorkspace={openWorkspace}
            />
          ) : !isLoading && !rows.length ? (
            <TaskEmpty
              kind={error ? "error" : filtered ? "search" : "issues"}
              title={error ? msg("Could not load issues") : filtered ? msg("No matching issues") : mine ? msg("No issues assigned to you") : msg("No issues here yet")}
              description={
                error ??
                (filtered
                  ? msg("Try adjusting your search or filters.")
                  : mine
                    ? msg("Issues assigned to you will appear here.")
                    : everything && provider === "GitHub"
                      ? msg("Issues you’re involved in will appear here.")
                      : msg("Issues from the selected repositories will appear here."))
              }
              {...(error ? { action: msg("Retry"), onAction: () => void refresh() } : emptyIssueAction())}
            />
          ) : provider === "GitLab" ? (
            <GitLabTaskList rows={rows} loading={isLoading} stale={stale} error={error} onOpenItem={openItem} onStartWorkspace={start} onOpenExternal={(url) => void browse(url)} />
          ) : (
            <GitHubTaskList
              rows={rows}
              mode="issues"
              loading={isLoading}
              stale={stale}
              error={error}
              multiRepo={targets.length > 1 || everything}
              repoNameById={repoNameById}
              getAttachedWorkspace={getAttachedWorkspace}
              onOpenItem={openItem}
              onOpenWorkspace={openWorkspace}
              onStartWorkspace={start}
              onOpenExternal={(url) => void browse(url)}
            />
          )}
          {issues && <PaginationBar page={page} hasNext={loaded.length >= 30} disabled={isLoading} onPageChange={paginate} />}
        </RailPageBody>

        {linked && jiraSite && <LinkedJiraIssue issueKey={linked} siteId={jiraSite} close={() => link("")} />}
        {item && (item.kind === "MR" || item.kind === "PR") && item.repo ? (
          <ReviewDialog
            key={item.url}
            item={item}
            provider={item.provider}
            spaceId={space.id}
            accountId={spaceAccount(space, item.provider)}
            close={() => useTaskDialog.setState({ item: null })}
            attached={getAttachedWorkspace}
            openWorkspace={openWorkspace}
            start={start}
          />
        ) : item && (
          <IssueDialog key={item.url} item={item} accountId={spaceAccount(space, item.provider)} spaceId={space.id} workspace={getAttachedWorkspace(item)} openWorkspace={openWorkspace} />
        )}
        {creating && (
          <Issue
            provider={provider}
            projects={targets.map((id) => ({ id, name: projects[id]?.displayName ?? provider }))}
            close={() => create(false)}
            refresh={() => {
              resetFilters();
              void client.invalidateQueries({ queryKey: ["tasks"] });
            }}
          />
        )}
      </RailPage>
    </GitLabMedia>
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
      <DialogContent scrollable aria-describedby={undefined}>
        <DialogTitle>{t("tasks.hosted.new", "New issue")}</DialogTitle>
        <Field label={msg("Repository")}>
          <SelectField
            value={id}
            className="w-full min-w-0"
            onValueChange={project}
            aria-label={msg("Repository")}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
          />
        </Field>
        {id === "Jira" && <TrackerFields key={id} provider={id} change={setFields} />}
        <Field label={msg("Title")}>
          <Input value={title} onChange={(e) => name(e.target.value)} />
        </Field>
        {id !== "Jira" && (
          <Field label={msg("Labels")}>
            <Input value={labels} onChange={(e) => label(e.target.value)} />
          </Field>
        )}
        <TaskDescription value={body} change={describe} />
        {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            {msg("Cancel")}
          </Button>
          <Button
            disabled={!title.trim() || busy || (id === "Jira" && (!fields.project || !fields.issuetype))}
            onClick={() => void save()}
          >
            {t("tasks.hosted.new", "Create issue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
