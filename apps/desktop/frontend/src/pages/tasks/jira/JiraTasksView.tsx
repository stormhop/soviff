import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Columns3, List, Loader2, Plus } from "lucide-react";
import { useRefresh } from "@/components/ui/refresh-icon";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { Button } from "../../../shared/ui/button";
import { SelectField } from "../../../shared/ui/select";
import { ToggleGroup, ToggleGroupItem } from "../../../shared/ui/toggle-group";
import { RailPageHeader, RailPagePrimaryButton, RailPageRefreshButton } from "../../rail-page/RailPage";
import { JiraIcon } from "../../settings/ui/integrations/JiraIcon";
import { useAccountSwitch } from "../HostedAccounts";
import { TaskEmpty } from "../TaskEmpty";
import { jiraApi } from "./api";
import { findIssueWorkspaces, loadJiraState, loadSavedProjectKey, loadSavedViewMode, saveJiraState, saveSelectedProjectKey, saveViewMode } from "./helpers";
import { sameIssue, useIssueChats, type JiraIssueTarget } from "./issue-data";
import type { JiraIssueActions } from "./JiraBoard";
import { JiraBoardPicker, type JiraBoardChoice } from "./JiraBoardPicker";
import { JiraBoardView } from "./JiraBoardView";
import { JiraCreateIssueDialog } from "./JiraCreateIssueDialog";
import { JiraIssueBrowser } from "./JiraIssueBrowser";
import { JiraIssuePage } from "./JiraIssuePage";
import { JiraIssuePanel } from "./JiraIssuePanel";
import { JiraBoardSkeleton, JiraProgress } from "./JiraLoading";
import { useJiraTarget } from "./jira-target";
import { useJiraMove } from "./JiraMove";
import { JiraMyWork, useWorkWeek } from "./JiraMyWork";
import { JiraProjectPicker } from "./JiraProjectPicker";
import { JiraStartChat } from "./JiraStartChat";
import { JiraWorkDialog, type WorkEntry } from "./JiraWorkDialog";
import { formatDuration, isoDate, weekStart } from "./time";
import type { JiraIssue, JiraSiteSummary, JiraViewMode } from "./types";
import "./jira.css";

function TodayChip({ siteId, onOpen }: { siteId: string; onOpen: () => void }) {
  const today = isoDate(new Date());
  const { data } = useWorkWeek(siteId, weekStart(today));
  if (!data) return null;
  const logged = data.worklogs.filter((entry) => entry.date === today).reduce((sum, entry) => sum + entry.seconds, 0);
  const norm = data.hoursPerDay * 3600;
  return (
    <Button variant="ghost-muted" size="toolbar" className="jira-today" onClick={onOpen}>
      <span className="tabular-nums">{msg("Today {{shown}} of {{total}}", { shown: formatDuration(logged), total: formatDuration(norm) })}</span>
      <span className="jira-meter" aria-hidden="true"><i data-tone="spent" style={{ width: Math.min(100, (logged / norm) * 100) + "%" }} /></span>
    </Button>
  );
}

export function JiraTasksView({ headerScope, activeSite = "" }: { headerScope?: React.ReactNode; activeSite?: string }) {
  const status = useQuery({
    queryKey: ["jira-connection-status"],
    staleTime: 30_000,
    queryFn: ({ signal }) => jiraApi.status(signal),
  });
  const { refresh, refreshing } = useRefresh(() => status.refetch());
  if (status.data?.connected)
    return <ConnectedJira key={activeSite} headerScope={headerScope} activeSite={status.data.activeSiteId ?? activeSite} sites={status.data.sites} />;
  return (
    <>
      <RailPageHeader title={msg("Tasks")} scope={headerScope}>
        <RailPageRefreshButton label={msg("Refresh")} busy={refreshing} onRefresh={() => void refresh()} />
      </RailPageHeader>
      {status.isLoading ? (
        <div className="loading-cue mt-4 flex items-center justify-center py-14"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
      ) : status.error ? (
        <TaskEmpty kind="error" title={msg("Could not connect to Jira")} description={String(status.error)} action={msg("Retry")} onAction={() => void refresh()} />
      ) : (
        <TaskEmpty
          kind="issues"
          title={msg("Connect your Jira site")}
          description={msg("Work with your board, log time and start chats from issues without opening Jira.")}
          action={msg("Connect Jira")}
          onAction={() => useRouterStore.getState().navigate({ screen: "settings", settingsSection: "integrations" })}
        />
      )}
    </>
  );
}

function ConnectedJira({ headerScope, activeSite, sites }: { headerScope?: React.ReactNode; activeSite: string; sites: JiraSiteSummary[] }) {
  const client = useQueryClient();
  const { change, busy } = useAccountSwitch();
  const workspacesById = useWorkspacesStore((state) => state.byId);
  const [siteId, setSiteId] = useState(activeSite);
  const site = siteId === "all" ? activeSite : siteId;
  const [view, setView] = useState<JiraViewMode>(loadSavedViewMode);
  const [board, setBoard] = useState<JiraBoardChoice | null>(() => loadJiraState("board", activeSite, null));
  const [projectKey, setProjectKey] = useState(() => loadSavedProjectKey(activeSite));
  const [selected, setSelected] = useState<JiraIssue | null>(null);
  const [page, setPage] = useState<{ target: JiraIssueTarget; initial?: JiraIssue } | null>(null);
  const [chatIssue, setChatIssue] = useState<JiraIssue | null>(null);
  const [entry, setEntry] = useState<{ siteId: string; entry: WorkEntry } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const move = useJiraMove();
  const chatsFor = useIssueChats();
  const incoming = useJiraTarget((state) => state.target);
  useEffect(() => {
    if (!incoming) return;
    setPage({ target: incoming });
    useJiraTarget.setState({ target: null });
  }, [incoming]);

  const projectsQuery = useQuery({
    queryKey: ["jira-projects", siteId],
    staleTime: 60_000,
    queryFn: ({ signal }) => jiraApi.listProjects(siteId, signal),
  });
  const projects = useMemo(() => (projectsQuery.data ?? []).map((project) => {
    if (siteId !== "all") return project;
    const owner = sites.find((item) => item.id === project.siteId);
    return { ...project, siteName: [owner?.displayName || project.siteName, owner?.email].filter(Boolean).join(" · ") };
  }), [projectsQuery.data, siteId, sites]);
  const filterProjects = siteId === "all" ? [...new Map(projects.map((project) => [project.key, project])).values()] : projects;
  useEffect(() => {
    if (!projects.length || !projectKey || projects.some((project) => project.key === projectKey)) return;
    setProjectKey("");
    saveSelectedProjectKey("", siteId);
  }, [projects, projectKey, siteId]);

  const boards = useQuery({
    queryKey: ["jira-boards", site, ""],
    enabled: view === "board" && siteId !== "all" && !board,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => jiraApi.boards(site, "", signal),
  });
  const pickBoard = (next: JiraBoardChoice) => {
    setSelected(null);
    setBoard(next);
    saveJiraState("board", site, next);
  };
  const only = boards.data?.length === 1 ? boards.data[0] : undefined;
  useEffect(() => {
    if (!board && only) pickBoard({ id: only.id, name: only.name });
  });

  const { refresh, refreshing } = useRefresh(() =>
    client.refetchQueries({ type: "active", predicate: ({ queryKey }) => String(queryKey[0]).startsWith("jira-") }));

  const actions: JiraIssueActions = {
    select: (issue) => {
      if (selected && sameIssue(selected, issue)) return close();
      trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setSelected(issue);
    },
    open: (issue) => setPage({ target: { key: issue.key, siteId: issue.siteId }, initial: "title" in issue ? (issue as JiraIssue) : undefined }),
    chat: setChatIssue,
    log: (issue) => setEntry({ siteId: issue.siteId || site, entry: { key: issue.key, title: issue.title } }),
  };
  function close() {
    setSelected(null);
    trigger.current?.focus({ preventScroll: true });
  }
  function changeView(next: JiraViewMode) {
    setPage(null);
    setSelected(null);
    setView(next);
    saveViewMode(next);
  }
  const shown = page ?? selected;
  const escape = useRef(() => {});
  escape.current = () => (page ? setPage(null) : close());
  useEffect(() => {
    if (!shown) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[data-state="open"][role="dialog"], [role="menu"]')) return;
      const field = document.activeElement;
      if (field instanceof HTMLElement && field.matches("input, textarea") && (field as HTMLInputElement).value) return field.blur();
      escape.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [!!shown]);

  const reviewsFor = (issue: JiraIssueTarget) =>
    findIssueWorkspaces({ key: issue.key, url: "" }, Object.values(workspacesById)).filter((workspace) => workspace.review?.url);
  const onBoard = view === "board" && siteId !== "all" && !!board?.id;
  const choosing = view === "board" && siteId !== "all" && !board && (boards.isLoading || (boards.data?.length ?? 0) > 1);
  const backLabels: Record<JiraViewMode, string> = { board: msg("Board"), list: msg("List"), time: msg("My work") };

  return (
    <div className="jira-page flex min-h-0 flex-1 flex-col overflow-hidden">
      <RailPageHeader
        title={msg("Tasks")}
        scope={
          <>
            {headerScope}
            {sites.length > 1 && (
              <SelectField
                size="xs"
                className="max-w-45 min-w-0"
                aria-label={msg("Jira site")}
                value={siteId}
                disabled={busy}
                onValueChange={async (value) => {
                  if (value !== "all" && value !== activeSite) return void (await change("Jira", "select", value));
                  setPage(null);
                  setSelected(null);
                  setSiteId(value);
                  setProjectKey(loadSavedProjectKey(value));
                }}
                options={[
                  { value: "all", label: msg("All Jira sites") },
                  ...sites.map((item) => ({ value: item.id, label: [item.displayName, item.email].filter(Boolean).join(" · ") })),
                ]}
              />
            )}
            {view === "board" && siteId !== "all" && <JiraBoardPicker siteId={site} board={board} choosing={choosing} onSelect={(next) => { setPage(null); pickBoard(next); }} />}
            {(view === "list" || (view === "board" && !onBoard && !choosing)) && (
              <JiraProjectPicker
                projects={filterProjects}
                selectedProjectKey={projectKey}
                loading={projectsQuery.isLoading}
                onSelect={(key) => {
                  setPage(null);
                  setSelected(null);
                  setProjectKey(key);
                  saveSelectedProjectKey(key, siteId);
                }}
              />
            )}
          </>
        }
      >
        <TodayChip siteId={site} onOpen={() => changeView("time")} />
        <ToggleGroup type="single" variant="outline" size="toolbar-compact" value={view} aria-label={msg("Jira view")} onValueChange={(value) => { if (value) changeView(value as JiraViewMode); else if (page) setPage(null); }}>
          <ToggleGroupItem value="board"><Columns3 className="size-3.5" />{msg("Board")}</ToggleGroupItem>
          <ToggleGroupItem value="list"><List className="size-3.5" />{msg("List")}</ToggleGroupItem>
          <ToggleGroupItem value="time"><CalendarClock className="size-3.5" />{msg("My work")}</ToggleGroupItem>
        </ToggleGroup>
        {projects.length > 0 && <RailPagePrimaryButton label={msg("New issue")} ariaLabel={msg("New Jira issue")} icon={<Plus className="size-3.5" />} onClick={() => setCreateOpen(true)} />}
        <RailPageRefreshButton label={msg("Refresh")} busy={refreshing} onRefresh={() => void refresh()} />
      </RailPageHeader>

      {page && (
        <JiraIssuePage
          key={(page.target.siteId ?? "") + page.target.key}
          target={page.target}
          initial={page.initial}
          chats={chatsFor(page.target)}
          reviews={reviewsFor(page.target)}
          move={move}
          actions={actions}
          backLabel={backLabels[view]}
          onBack={() => setPage(null)}
        />
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1" hidden={!!page}>
        <JiraProgress active={busy} />
        {view === "time" ? (
          <JiraMyWork key={site} siteId={site} onEntry={(next) => setEntry({ siteId: site, entry: next })} />
        ) : choosing ? (
          boards.isLoading ? <JiraBoardSkeleton /> : (
            <div className="m-auto grid w-full max-w-sm gap-3 p-6 text-center">
              <JiraIcon className="mx-auto size-7 text-muted-foreground" />
              <h2 className="text-heading font-semibold">{msg("Choose your Jira board")}</h2>
              <div className="jira-repositories scrollbar-sleek text-left">
                {boards.data?.map((item) => <button key={item.id} type="button" className="jira-row" onClick={() => pickBoard({ id: item.id, name: item.name })}>{item.name}</button>)}
              </div>
              <Button variant="ghost-muted" onClick={() => pickBoard({ id: 0, name: "" })}>{msg("Without a board: by status")}</Button>
            </div>
          )
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {onBoard
              ? <JiraBoardView key={site + board!.id} siteId={site} boardId={board!.id} selected={selected} move={move} chatsFor={chatsFor} actions={actions} />
              : <JiraIssueBrowser key={view + siteId} siteId={siteId} projectKey={projectKey} view={view} selected={selected} move={move} chatsFor={chatsFor} actions={actions} />}
          </div>
        )}
        {selected && view !== "time" && (
          <JiraIssuePanel
            key={(selected.siteId ?? "") + selected.key}
            target={selected}
            initial={selected}
            chats={chatsFor(selected)}
            reviews={reviewsFor(selected)}
            move={move}
            actions={actions}
            onEntry={(next) => setEntry({ siteId: selected.siteId || site, entry: next })}
            onClose={close}
          />
        )}
      </div>

      {move.dialog}
      {chatIssue && <JiraStartChat issue={chatIssue} onClose={() => setChatIssue(null)} />}
      {entry && <JiraWorkDialog siteId={entry.siteId} entry={entry.entry} onClose={() => setEntry(null)} />}
      <JiraCreateIssueDialog
        open={createOpen}
        projects={projects}
        defaultProjectKey={projectKey}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          void client.invalidateQueries({ queryKey: ["jira-issues"] });
          void client.invalidateQueries({ queryKey: ["jira-board-issues"] });
          void client.invalidateQueries({ queryKey: ["jira-board-totals"] });
        }}
      />
    </div>
  );
}
