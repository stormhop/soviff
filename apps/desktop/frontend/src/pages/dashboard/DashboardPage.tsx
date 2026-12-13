import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, History, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { formatKeys, nativeWindow } from "../../app/platform";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import {
  workspaceStatusLabel,
  workspaceStatusDefinitions,
  workspaceStatusId,
} from "../../entities/workspace/model/workspace-statuses";
import { reportError, useAgents, type Agent } from "../../shared/api/activity";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { useRouterStore } from "../../shared/router/hash-router";
import { Checkbox } from "../../shared/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from "../../shared/ui/dropdown-menu";
import { Hint } from "../../shared/ui/Hint";
import { useFindInput } from "../../shared/ui/use-find-input";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { AgentRow, openAgentChat } from "./AgentRow";
import { agentRevision, groupAgents, lanes, type DashboardFilter } from "./agent-lanes";
import "./dashboard.css";

const dismissedKey = "hk-dismissed-agents";
const rowKey = (agent: Agent) => agent.id;
const filterLabels = {
  All: "All",
  "Needs You": "Waiting for you",
  Working: "In progress",
  Failed: "Errors",
  Done: "Done",
  Idle: "Inactive",
} as const;

function readDismissed(): Record<string, string> {
  try {
    const data = JSON.parse(localStorage.getItem(dismissedKey) || "{}");
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  return {};
}

function useDismissedAgents() {
  const [dismissed, setDismissed] = useState(readDismissed);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === dismissedKey || event.key === null) setDismissed(readDismissed());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const save = useCallback((next: Record<string, string>) => {
    setDismissed(next);
    try {
      localStorage.setItem(dismissedKey, JSON.stringify(next));
    } catch (error) {
      reportError(error);
    }
  }, []);
  const dismiss = useCallback(
    (agent: Agent) => save({ ...readDismissed(), [agent.id]: agentRevision(agent) }),
    [save],
  );
  return { dismissed, dismiss, restore: () => save({}) };
}

function openDashboardWindow() {
  if (nativeWindow) void api("dashboard/popout").catch(reportError);
  else window.open("/?popout=dashboard#screen=dashboard", "soviff-dashboard");
}

function BoardFilter({
  label,
  options,
  selected,
  set,
}: {
  label: string;
  options: string[][];
  selected: string[];
  set: (ids: string[]) => void;
}) {
  return (
    <div role="group" aria-label={label}>
      <div className="px-2 pt-2 text-2xs font-medium text-muted-foreground">{label}</div>
      {options.map(([id, text]) => (
        <DropdownMenuCheckboxItem
          key={id}
          checked={selected.includes(id)}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(v) => set(v ? [...selected, id] : selected.filter((s) => s !== id))}
        >
          {text}
        </DropdownMenuCheckboxItem>
      ))}
    </div>
  );
}

export function DashboardPage() {
  const query = useAgents();
  const projects = useProjectsStore((s) => s.byId);
  const workspaces = useWorkspacesStore((s) => s.byId);
  const idle = useSettingsStore((s) => s.settings.dashboardShowIdle);
  const definitions = useSettingsStore((s) => s.settings.workspaceBoardStatuses);
  const update = useSettingsStore((s) => s.updateSettings);
  const navigate = useRouterStore((s) => s.navigate);
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState("");
  const [search, find] = useState("");
  const searchInput = useFindInput();
  const [project, setProject] = useState<string[]>([]);
  const [status, setStatus] = useState<string[]>([]);
  const [pr, setPR] = useState<string[]>([]);
  const [now, tick] = useState(Date.now);
  const [selected, select] = useState<DashboardFilter>("All");
  const { dismissed, dismiss, restore } = useDismissedAgents();
  const popout = location.search.includes("popout=dashboard");
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!idle && selected === "Idle") select("All");
  }, [idle, selected]);
  const statuses = useMemo(
    () =>
      workspaceStatusDefinitions(
        { workspaceBoardStatuses: definitions },
        Object.values(workspaces).map((w) => w.workspaceStatus),
      ).filter((item) => !item.hidden),
    [definitions, workspaces],
  );
  const term = search.trim().toLowerCase();
  const { groups, hidden } = useMemo(() => {
    let hidden = 0;
    const matches = (query.data ?? []).filter((agent) => {
      const w = workspaces[agent.workspaceId];
      if (!w || w.isArchived) return false;
      if (dismissed[agent.id] === agentRevision(agent)) {
        hidden++;
        return false;
      }
      if (project.length && !project.includes(w.projectId)) return false;
      if (status.length && !status.includes(workspaceStatusId(w.workspaceStatus, statuses))) return false;
      const review = w.review ? (w.review.isDraft ? "draft" : w.review.state?.toLowerCase()) : "no review";
      if (pr.length && !pr.some((value) => value.toLowerCase() === review)) return false;
      return (
        !term ||
        [
          agent.title,
          agent.provider,
          agent.model,
          agent.preview,
          agent.approvalCommand,
          w.branch,
          w.displayName,
          projects[w.projectId]?.displayName,
          ...(agent.children?.map((child) => child.name) ?? []),
        ]
          .join(" ")
          .toLowerCase()
          .includes(term)
      );
    });
    return { groups: groupAgents(matches, now), hidden };
  }, [query.data, workspaces, projects, project, status, statuses, pr, term, dismissed, now]);
  const all = useMemo(
    () => lanes.flatMap((lane) => (lane === "Idle" && !idle ? [] : groups[lane])),
    [idle, groups],
  );
  const rows = selected === "All" ? all : groups[selected];
  const filters: DashboardFilter[] = ["All", ...lanes.filter((lane) => lane !== "Idle" || idle)];
  const filterCount = project.length + status.length + pr.length;
  const filtered = !!(term || filterCount || selected !== "All");
  const clear = () => {
    select("All");
    setProject([]);
    setPR([]);
    setStatus([]);
    find("");
  };
  const setIdle = (show: boolean) => void update({ dashboardShowIdle: show }).catch(reportError);
  useEffect(() => {
    scroll?.scrollTo({ top: 0 });
  }, [scroll, selected, project, status, pr, term]);
  return (
    <main className="rail-page board-page agent-dashboard" data-popout={popout || undefined}>
      <header className="section-header dashboard-header">
        <h1>{msg("Agent dashboard")}</h1>
        <label className="board-search">
          <Search size={14} />
          <input
            ref={searchInput}
            aria-label={msg("Search agents")}
            aria-keyshortcuts="Meta+F Control+F"
            placeholder={msg("Search agents…")}
            value={search}
            onChange={(e) => find(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" && term && rows.length === 1) {
                e.preventDefault();
                openAgentChat(rows[0].workspaceId, rows[0].id);
              } else if (e.key === "Escape" && search) {
                e.preventDefault();
                e.stopPropagation();
                find("");
              }
            }}
          />
          {!search && <kbd>{formatKeys(["mod", "F"])}</kbd>}
          {term && rows.length === 1 && <kbd>↵</kbd>}
          {search && (
            <button aria-label={msg("Clear search")} onClick={() => find("")}>
              <X size={13} />
            </button>
          )}
        </label>
        <DropdownMenu>
          <Hint label={msg("Filters")}>
            <DropdownMenuTrigger asChild>
              <button
                className="dashboard-tool"
                aria-label={msg("Filters")}
                data-on={filterCount > 0 || undefined}
              >
                <SlidersHorizontal size={15} />
              </button>
            </DropdownMenuTrigger>
          </Hint>
          <DropdownMenuContent align="end" className="w-60 overscroll-none">
            <BoardFilter
              label={msg("Project")}
              options={Object.values(projects).map((p) => [p.id, p.displayName])}
              selected={project}
              set={setProject}
            />
            <BoardFilter
              label={msg("Workspace status")}
              options={statuses.map((item) => [item.id, workspaceStatusLabel(item)])}
              selected={status}
              set={setStatus}
            />
            <BoardFilter
              label={msg("PR / MR status")}
              options={["Open", "Draft", "Merged", "Closed", "No review"].map((item) => [item, msg(item)])}
              selected={pr}
              set={setPR}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        {!popout && (
          <>
            <Hint label={msg("Open session history")}>
              <button
                aria-label={msg("Open session history")}
                className="dashboard-tool"
                onClick={() => navigate({ screen: "agents" })}
              >
                <History size={15} />
              </button>
            </Hint>
            <Hint label={msg("Pop out")}>
              <button
                aria-label={msg("Pop out")}
                className="dashboard-tool dashboard-popout"
                onClick={openDashboardWindow}
              >
                <ExternalLink size={15} />
              </button>
            </Hint>
          </>
        )}
      </header>
      <div className="dashboard-toolbar">
        <div className="dashboard-lanes" role="group" aria-label={msg("Agent status")}>
          {filters.map((lane) => (
            <button key={lane} data-state={lane} aria-pressed={selected === lane} onClick={() => select(lane)}>
              {msg(filterLabels[lane])}
              <span>{lane === "All" ? all.length : groups[lane].length}</span>
            </button>
          ))}
        </div>
        <div className="dashboard-options">
          {hidden > 0 && (
            <Hint label={msg("Restore hidden agents")}>
              <button className="dashboard-restore" onClick={restore} aria-label={msg("Restore hidden agents")}>
                <RotateCcw size={12} />
                {hidden}
              </button>
            </Hint>
          )}
          <label>
            <Checkbox
              aria-label={msg("Show idle agents")}
              checked={idle}
              onCheckedChange={(v) => setIdle(v === true)}
            />
            {msg("Include inactive")}
          </label>
        </div>
      </div>
      {filterCount > 0 && (
        <div className="dashboard-filters">
          {project.map((id) => (
            <button key={id} onClick={() => setProject(project.filter((p) => p !== id))}>
              {projects[id]?.displayName} <X size={11} />
            </button>
          ))}
          {status.map((id) => (
            <button key={id} onClick={() => setStatus(status.filter((p) => p !== id))}>
              {statuses.find((entry) => entry.id === id)?.label ?? id} <X size={11} />
            </button>
          ))}
          {pr.map((id) => (
            <button key={id} onClick={() => setPR(pr.filter((p) => p !== id))}>
              {msg(id)} <X size={11} />
            </button>
          ))}
          <button onClick={clear}>{msg("Clear all filters")}</button>
        </div>
      )}
      {query.isError && (
        <p role="alert" className="dashboard-error">
          {String(query.error)} <button onClick={() => void query.refetch()}>{msg("Retry")}</button>
        </p>
      )}
      <div
        className="dashboard-scroll scrollbar-sleek"
        ref={setScroll}
        onFocusCapture={(event) =>
          setFocused(event.target.closest<HTMLElement>("[data-row-id]")?.dataset.rowId ?? "")
        }
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused("");
        }}
      >
        {query.isPending && (
          <p role="status" className="dashboard-empty">
            {msg("Loading…")}
          </p>
        )}
        {query.isSuccess && !rows.length && (
          <div className="dashboard-empty">
            <strong>{filtered ? msg("No matching agents") : msg("No active agents")}</strong>
            {filtered ? (
              <button onClick={clear}>{msg("Clear all filters")}</button>
            ) : (
              <>
                <p>{msg("Requests, live work and results from the last 30 minutes appear here.")}</p>
                {!idle && !!groups.Idle.length && (
                  <button onClick={() => setIdle(true)}>{msg("Show idle agents")}</button>
                )}
                {!popout && (
                  <button onClick={() => navigate({ screen: "agents" })}>{msg("Open session history")}</button>
                )}
              </>
            )}
          </div>
        )}
        <VirtualizedList
          rows={rows}
          getRowKey={rowKey}
          scrollElement={scroll}
          activeRowKey={focused}
          revealActiveRowOnKeyChangeOnly
          estimateRowHeightPx={76}
          renderRow={(agent) => <AgentRow key={agent.id} agent={agent} now={now} dismiss={dismiss} />}
        />
      </div>
    </main>
  );
}
