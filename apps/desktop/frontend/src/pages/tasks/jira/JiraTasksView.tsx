import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Columns3, List, Plus } from "lucide-react";
import { useRefresh } from "@/components/ui/refresh-icon";
import { useTaskWorkspaces } from "../use-task-workspaces";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { Button } from "../../../shared/ui/button";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { SelectField } from "../../../shared/ui/select";
import { ToggleGroup, ToggleGroupItem } from "../../../shared/ui/toggle-group";
import { RailPageHeader, RailPagePrimaryButton, RailPageRefreshButton } from "../../rail-page/RailPage";
import { JiraIcon } from "../../settings/ui/integrations/JiraIcon";
import { reportAccount } from "../../../features/spaces/connections";
import { SpaceConnection } from "../../../features/spaces/SpaceConnection";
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
import type { JiraIssue, JiraProject, JiraViewMode } from "./types";
import "./jira.css";

const noProjects: JiraProject[] = [];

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

export function JiraTasksView({ siteId: site, spaceId }: { siteId: string; spaceId: string }) {
  const client = useQueryClient();
  const workspaces = useTaskWorkspaces();
  const stateKey = spaceId + ":" + site;
  const [view, setView] = useState<JiraViewMode>(loadSavedViewMode);
  const [board, setBoard] = useState<JiraBoardChoice | null>(() => loadJiraState("board", stateKey, loadJiraState("board", site, null)));
  const [projectKey, setProjectKey] = useState(() => loadSavedProjectKey(stateKey));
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
    setPage({ target: { ...incoming, siteId: incoming.siteId || site } });
    useJiraTarget.setState({ target: null });
  }, [incoming, site]);

  const projectsQuery = useQuery({
    queryKey: ["jira-projects", site],
    staleTime: 60_000,
    queryFn: ({ signal }) => jiraApi.listProjects(site, signal),
  });
  const projects = projectsQuery.data ?? noProjects;
  useEffect(() => {
    if (!projects.length || !projectKey || projects.some((project) => project.key === projectKey)) return;
    setProjectKey("");
    saveSelectedProjectKey("", stateKey);
  }, [projects, projectKey, stateKey]);

  useEffect(() => {
    if (!projectsQuery.isPending) reportAccount("Jira", site, projectsQuery.error, projectsQuery.error ? projectsQuery.errorUpdatedAt : projectsQuery.dataUpdatedAt);
  }, [projectsQuery.isPending, projectsQuery.error, projectsQuery.errorUpdatedAt, projectsQuery.dataUpdatedAt, site]);

  const boards = useQuery({
    queryKey: ["jira-boards", site, ""],
    enabled: view === "board" && !board,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => jiraApi.boards(site, "", signal),
  });
  const pickBoard = (next: JiraBoardChoice) => {
    setSelected(null);
    setBoard(next);
    saveJiraState("board", stateKey, next);
  };
  const only = boards.data?.length === 1 ? boards.data[0] : undefined;
  useEffect(() => {
    if (!board && only) pickBoard({ id: only.id, name: only.name });
  });

  const { refresh, refreshing } = useRefresh(() =>
    client.refetchQueries({ type: "active", predicate: ({ queryKey }) =>
      String(queryKey[0]).startsWith("jira-") && !["jira-edit", "jira-edit-inline", "jira-description-preview"].includes(String(queryKey[0]))
    }));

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
      if (field?.closest(".task-agent-panel, [contenteditable=true]")) return;
      if (field instanceof HTMLElement && field.matches("input, textarea") && (field as HTMLInputElement).value) return field.blur();
      escape.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [!!shown]);

  const reviewsFor = (issue: JiraIssueTarget) =>
    findIssueWorkspaces({ key: issue.key, url: "" }, workspaces).filter((workspace) => workspace.review?.url);
  const onBoard = view === "board" && !!board?.id;
  const choosing = view === "board" && !board && (boards.isLoading || (boards.data?.length ?? 0) > 1);
  const backLabels: Record<JiraViewMode, string> = { board: msg("Board"), list: msg("List"), time: msg("My work") };

  return (
    <div className="jira-page flex min-h-0 flex-1 flex-col overflow-hidden">
      <RailPageHeader
        title={msg("Jira")}
        scope={
          <>
            <SpaceConnection service="Jira" />
            {view === "board" && <JiraBoardPicker siteId={site} board={board} choosing={choosing} onSelect={(next) => { setPage(null); pickBoard(next); }} />}
            {(view === "list" || (view === "board" && !onBoard && !choosing)) && (
              <JiraProjectPicker
                projects={projects}
                selectedProjectKey={projectKey}
                loading={projectsQuery.isLoading}
                onSelect={(key) => {
                  setPage(null);
                  setSelected(null);
                  setProjectKey(key);
                  saveSelectedProjectKey(key, stateKey);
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
                {view === "time" ? (
          <JiraMyWork key={site} siteId={site} onEntry={(next) => setEntry({ siteId: site, entry: next })} />
        ) : choosing ? (
          boards.isLoading ? <><JiraProgress active /><JiraBoardSkeleton /></> : (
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
              ? <JiraBoardView refreshing={refreshing} key={site + board!.id} siteId={site} boardId={board!.id} selected={selected} move={move} chatsFor={chatsFor} actions={actions} />
              : <JiraIssueBrowser refreshing={refreshing} key={view + site} siteId={site} projectKey={projectKey} view={view} selected={selected} move={move} chatsFor={chatsFor} actions={actions} />}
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
