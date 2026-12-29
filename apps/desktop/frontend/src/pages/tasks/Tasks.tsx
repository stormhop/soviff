import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import type { Space } from "../../entities/session/model/generated";
import { useProjectsStore, useProjectIds } from "../../entities/project/model/projects-store";
import { pausedAccount, projectSpaceId, spaceAccount, spaceConnected, spaceName, useActiveSpace, useSpaces } from "../../entities/space/model/spaces";
import { useAttachedWorkspace } from "./use-task-workspaces";
import { reportAccount, services, useConnections, useRejected, type Service } from "../../features/spaces/connections";
import { switchService } from "../../features/spaces/connect-account";
import { openSpaceDialog } from "../../features/spaces/space-dialogs";
import { SpaceConnection } from "../../features/spaces/SpaceConnection";
import { reportError } from "../../shared/api/activity";
import { api } from "../../shared/api/client";
import { EnglishUI, msg as localMsg } from "../../shared/i18n/use-translate";
import { msg, t } from "../../shared/i18n/english";
import { isTaskSource, underlyingRoute, useRouterStore } from "../../shared/router/hash-router";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Field } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { SkeletonRows } from "../../shared/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/toggle-group";
import { useRefresh } from "@/components/ui/refresh-icon";
import { SelectField } from "@/components/ui/select";
import {
  RailPage,
  RailPageBody,
  RailPageHeader,
  RailPageRefreshButton,
} from "../rail-page/RailPage";
import { source, useTaskDialog, type Task } from "./data";
import { TaskResults, useListTransition } from "./TaskResults";
import { IssueList, type IssuePosition } from "./IssueList";
import { HostedFilters } from "./gitlab/GitLabFilters";
import { defaultMergeQuery, forRole, roleAfterEdit, serverFilter, type MergeQuery } from "./gitlab/filters";
import { mergeScope } from "./gitlab/merge-view";
import { GitLabMergeRequests } from "./gitlab/GitLabMergeRequests";
import { GitLabMedia } from "./gitlab/media";
import { reviewWords } from "./gitlab/words";
import { formatHostedError } from "./hosted-error";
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

type IssuesView = { text: string; options: MergeQuery; page: number; position: IssuePosition };

function ServiceEmpty({ service, retry, children }: { service: Service; retry?: () => void; children: React.ReactNode }) {
  return (
    <EnglishUI value={service !== "Jira"}>
      <RailPage className="tasks-page">
        <RailPageHeader title={service} scope={<SpaceConnection service={service} />}>
          {retry && <RailPageRefreshButton label={service === "Jira" ? localMsg("Refresh") : msg("Refresh")} busy={false} onRefresh={retry} />}
        </RailPageHeader>
        {children}
      </RailPage>
    </EnglishUI>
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
  const label = service === "Jira" ? localMsg : msg;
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
                title: label("{{provider}} is off in “{{space}}”", { provider: service, space: spaceName(space) }),
                description: label("The account is saved. Other spaces are not affected."),
                action: label("Turn on"),
                onAction: () => void switchService(client, space.id, service, true).catch(reportError),
              }
            : {
                title: label("{{provider}} is not connected to “{{space}}”", { provider: service, space: spaceName(space) }),
                description: label("Choose an account from another space or sign in with a new one."),
                action: label("Connect {{provider}}", { provider: service }),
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
          title={label("{{host}} did not accept the token", { host: connection?.host ?? service })}
          description={label("The token may have expired. Update it for the space “{{space}}”. Projects and chats work as usual.", { space: spaceName(space) })}
          action={label("Update token")}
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
  return <EnglishUI value><HostedTasks key={[space.id, service, accountId].join()} space={space} provider={service} accountId={accountId} issues={route.screen === "tasks" && !!route.issues} /></EnglishUI>;
}

function HostedTasks({ space, provider, accountId, issues }: { space: Space; provider: "GitHub" | "GitLab"; accountId: string; issues: boolean }) {
  const allIds = useProjectIds();
  const client = useQueryClient();
  const projects = useProjectsStore((s) => s.byId);
  const spaces = useSpaces();
  const getAttachedWorkspace = useAttachedWorkspace();
  const ids = allIds.filter((id) => projects[id] && projectSpaceId(projects[id], spaces) === space.id);
  const connection = useConnections().of(space, provider);
  const scopeKey = "soviff.tasks.repository." + space.id + "." + provider;
  const [linked, link] = useState("");
  const [chosen, choose] = useState(() => localStorage.getItem(scopeKey) ?? "");
  const viewKey = useMemo(() => ["issues-view", scopeKey, accountId], [scopeKey, accountId]);
  const [memory] = useState(() => client.getQueryData<IssuesView>(viewKey));
  const [text, search] = useState(memory?.text ?? "");
  const [query, setQuery] = useState(memory?.text.trim() ?? "");
  const [options, setOptions] = useState<MergeQuery>(memory?.options ?? { ...defaultMergeQuery, state: "all", role: "all" });
  const [split, setSplit] = useState(() => localStorage.getItem("soviff.tasks.issues.layout") === "split");
  const { role, state, sort, filters } = options;
  const mine = role === "assigned";
  const [page, paginate] = useState(memory?.page ?? 1);
  const position = useRef<IssuePosition>(memory?.position ?? { scroll: 0, url: "" });
  useLayoutEffect(
    () => () => {
      client.setQueryData<IssuesView>(viewKey, { text, options, page, position: position.current });
    },
    [client, viewKey, text, options, page],
  );
  const [creating, create] = useState(false);
  const item = useTaskDialog((s) => s.item);

  useEffect(() => {
    if (query === text.trim()) return;
    const timer = setTimeout(() => {
      setQuery(text.trim());
      paginate(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [text, query]);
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
      const order = serverFilter(state, filters, sort);
      const params = {
        provider,
        spaceId: space.id,
        account: { siteId: accountId },
        projectId,
        projectIds,
        action: role,
        issueFilter: {
          state: state === "opened" ? "open" : state,
          assignee: filters.assignee,
          label: filters.labels,
          author: filters.author,
          milestone: filters.milestone,
          orderBy: order.orderBy,
          sort: order.sort,
        },
        offset: page,
        query,
      };
      return {
        queryKey: ["tasks", params],
        queryFn: ({ signal }: { signal: AbortSignal }) => api<Task[]>("hosted/inbox/issues", params, signal),
        retry: false,
        refetchInterval: 60_000,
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
      ...(issues ? ["tasks", "task-issue", "task-comments"] : ["review-inbox"]).map((key) =>
        client.invalidateQueries({ queryKey: [key] }),
      ),
    ]),
  );
  const loaded = issueResult?.data ?? [];
  const error = issueResult?.error ? formatHostedError(provider, issueResult.error) : undefined;
  const isLoading = !issueResult || issueResult.isPending;
  const lastIssues = useRef<Task[]>([]);
  useEffect(() => {
    if (issues && !isLoading) lastIssues.current = loaded;
  });
  const rows = isLoading ? lastIssues.current : loaded;
  const transition = useListTransition(
    JSON.stringify([issues, scopeKey, chosen, projectIds, page, options, query]),
    !!issueResult?.isFetching,
  );
  const busy = isLoading || transition || refreshing || query !== text.trim();

  function resetFilters() {
    search("");
    setQuery("");
    setOptions({ ...defaultMergeQuery, state: "all", role: "all" });
    paginate(1);
  }
  function changeRepository(value: string) {
    choose(value);
    localStorage.setItem(scopeKey, value);
    setOptions({ ...options, filters: defaultMergeQuery.filters });
    lastIssues.current = [];
    paginate(1);
  }

  const media = useMemo(() => ({ accountId, spaceId: space.id }), [accountId, space.id]);
  const repoNameById = useMemo(
    () => Object.fromEntries(Object.entries(projects).map(([id, project]) => [id, project.displayName])),
    [projects],
  );
  const filtered = !!query || state !== "all" || role === "author" || Object.values(filters).some(Boolean) || page > 1;
  function emptyIssueAction() {
    if (filtered || mine) return { action: msg("Reset filters"), onAction: resetFilters };
    if (repo) return { action: msg("All repositories"), onAction: () => changeRepository("") };
    if (targets.length) return { action: t("tasks.hosted.new", "New issue"), onAction: () => create(true) };
    return {};
  }
  const sourceError = !available.length && ids.length ? sources.find((q) => q.error)?.error : undefined;

  return (
    <GitLabMedia value={media}>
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
          <RailPageRefreshButton label={msg("Refresh")} busy={refreshing} onRefresh={() => void refresh()} />
        </RailPageHeader>

        {issues && (
          <HostedFilters
            key={scopeKey + chosen}
            value={options}
            text={text}
            search={search}
            split={split}
            toggle={(next) => {
              setSplit(next);
              localStorage.setItem("soviff.tasks.issues.layout", next ? "split" : "list");
            }}
            rows={loaded}
            count={!isLoading && !error && page === 1 && loaded.length < 30 ? loaded.length : undefined}
            userScope={{
              provider, accountId, spaceId: space.id,
              projectId: repo || (projectIds?.length === 1 ? projectIds[0] : undefined),
              projectIds, login: connection?.login,
            }}
            scope={"issues." + mergeScope(provider, space.id, accountId, chosen)}
            byProject={!everything}
            createProjects={targets}
            createIssue={() => create(true)}
            update={(patch) => {
              const next = { ...options, ...patch };
              if (patch.role) next.filters = forRole(next.role, next.filters);
              if (patch.filters) next.role = roleAfterEdit(next.role, next.filters);
              setOptions(next);
              paginate(1);
            }}
            apply={(entry) => {
              search(entry.text);
              setQuery(entry.text);
              setOptions(entry.options);
              paginate(1);
            }}
          />
        )}

        <RailPageBody>
          {sourcesPending ? (
            <TaskResults busy stale={false}><SkeletonRows rows={8} detail trailing className="px-(--rail-page-gutter) py-2" /></TaskResults>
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
              refreshing={refreshing}
              accountId={accountId}
              openJira={openJira}
              attached={getAttachedWorkspace}
            />
          ) : (
            <TaskResults busy={busy} stale={busy && (!isLoading || rows.length > 0)}>
            {!isLoading && !rows.length ? (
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
          ) : (
            <IssueList
              key={scopeKey + chosen}
              provider={provider}
              accountId={accountId}
              spaceId={space.id}
              rows={rows}
              loading={isLoading}
              error={error}
              split={split}
              repoNameById={repoNameById}
              attached={getAttachedWorkspace}
              position={position}
            />
            )}
            </TaskResults>
          )}
          {issues && <PaginationBar page={page} hasNext={rows.length >= 30} disabled={busy} onPageChange={paginate} />}
        </RailPageBody>

        {linked && jiraSite && <EnglishUI value={false}><LinkedJiraIssue issueKey={linked} siteId={jiraSite} close={() => link("")} /></EnglishUI>}
        {item && (item.kind === "MR" || item.kind === "PR") && item.repo && (
          <ReviewDialog
            key={item.url}
            item={item}
            provider={item.provider}
            spaceId={space.id}
            accountId={spaceAccount(space, item.provider)}
            close={() => useTaskDialog.setState({ item: null })}
            attached={getAttachedWorkspace}
          />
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
