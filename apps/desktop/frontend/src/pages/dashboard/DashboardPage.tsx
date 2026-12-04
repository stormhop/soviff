import { Checkbox } from "@/components/ui/checkbox";
import { SelectField } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from "../../shared/ui/dropdown-menu";
import { nativeWindow } from "../../app/platform";
import { useState, useEffect, type ReactNode } from "react";
import {
  Circle,
  CircleCheck,
  CircleGauge,
  ScanEye,
  FolderGit2,
  MessageCircleQuestion,
  ExternalLink,
  CircleDot,
  Search,
  Filter,
} from "lucide-react";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import {
  ApprovalButtons,
  WorkspaceLabel,
} from "../activity/ActivityPage";
import {
  useAgents,
  openTarget,
  reportError,
  type Agent,
} from "../../shared/api/activity";
import { api } from "../../shared/api/client";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { updateWorkspace } from "../../shared/api/workspaces";
import { AgentStateDot } from "../../shared/ui/agent-state-dot";
import { AgentIcon } from "../../shared/ui/agent-icon";
const keyOf = (a: { id: string }) => a.id;
const defaults = ["todo", "in-progress", "in-review", "completed"];
const statusName = (s: string) =>
  s.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
function statuses(custom: string, existing: (string | undefined)[]) {
  return [
    ...new Set(
      [
        ...defaults,
        ...custom.split(",").map((s) => s.trim()),
        ...existing,
      ].filter((s): s is string => !!s),
    ),
  ];
}
function Lane<T extends { id: string }>({
  title,
  rows,
  render,
  drop,
}: {
  title: string;
  rows: T[];
  render: (row: T) => ReactNode;
  drop?: (id: string) => void;
}) {
  const [focusedRow, setFocusedRow] = useState<string>();
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const StatusIcon = ({ Todo: Circle, "In progress": CircleGauge, "In review": ScanEye, Completed: CircleCheck })[title] ?? CircleDot;
  return (
    <section
      className="agent-lane"
      data-state={title}
      onDragOver={(e) => {
        if (drop) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        const id = e.dataTransfer.getData("application/x-hunklo-workspace");
        if (id) drop?.(id);
      }}
    >
      <h2>
        {drop && <StatusIcon size={14} />}
        {title}
        <span>{rows.length}</span>
      </h2>
      <div
        className="agent-lane-scroll"
        ref={setScroll}
        onFocusCapture={(e) =>
          setFocusedRow(
            e.target.closest<HTMLElement>("[data-row-id]")?.dataset.rowId,
          )
        }
      >
        {!rows.length && <p className="lane-empty">{drop ? "Empty" : "None"}</p>}
        <VirtualizedList
          rows={rows}
          activeRowKey={focusedRow}
          revealActiveRowOnKeyChangeOnly
          getRowKey={keyOf}
          renderRow={render}
          scrollElement={scroll}
          estimateRowHeightPx={120}
        />
      </div>
    </section>
  );
}
export function WorkspaceBoard() {
  const workspaces = useWorkspacesStore((s) => s.byId),
    custom = useSettingsStore((s) => s.settings.workspaceStatuses);
  const [query, search] = useState("");
  const rows = Object.values(workspaces).filter((w) => !w.isArchived),
    columns = statuses(
      custom,
      rows.map((w) => w.workspaceStatus),
    );
  const move = (id: string, status: string) =>
    void updateWorkspace(id, { workspaceStatus: status }).catch(reportError);
  return (
    <main className="board-page workspace-board">
      <header>
        <h1>Workspace board</h1>
        <label className="board-search"><Search size={14} /><input aria-label="Search workspaces" placeholder="Search workspaces…" value={query} onChange={(e) => search(e.target.value)} /></label>
      </header>
      <div className="agent-board">
        {columns.map((status) => (
          <Lane
            key={status}
            title={statusName(status)}
            rows={rows.filter((w) => (w.workspaceStatus || "todo") === status && [w.displayName, w.branch, w.comment].join(" ").toLowerCase().includes(query.trim().toLowerCase()))}
            drop={(id) => move(id, status)}
            render={(w) => (
              <article
                key={w.id}
                className="agent-card"
                data-row-id={w.id}
                draggable
                onDragStart={(e) =>
                  e.dataTransfer.setData("application/x-hunklo-workspace", w.id)
                }
              >
                <button
                  className="agent-title"
                  onClick={() => openTarget(w.id)}
                >
                  <FolderGit2 size={16} />
                  {w.displayName}
                </button>
                <p>{w.comment || w.branch}</p>
                <SelectField
                  aria-label={"Move " + w.displayName}
                  value={status}
                  onValueChange={(value) => move(w.id, value)}
                  size="xs"
                  options={columns.map((c) => ({ value: c, label: statusName(c) }))}
                />
              </article>
            )}
          />
        ))}
      </div>
    </main>
  );
}
function lane(a: Agent, now: number) {
  if (
    a.approvalId ||
    a.status === "waiting_approval" ||
    a.status === "paused" ||
    a.status === "failed"
  )
    return "Needs You";
  if (["running", "starting"].includes(a.status)) return "Working";
  if (a.status === "completed" && now - Date.parse(a.updatedAt) < 1800000)
    return "Done";
  return "Idle";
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
      <div className="px-2 pt-2 text-[11px] font-medium text-muted-foreground">{label}</div>
      {options.map(([id, text]) => (
        <DropdownMenuCheckboxItem
          key={id}
          checked={selected.includes(id)}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(v) =>
            set(v ? [...selected, id] : selected.filter((s) => s !== id))
          }
        >
          {text}
        </DropdownMenuCheckboxItem>
      ))}
    </div>
  );
}
export function DashboardPage() {
  const query = useAgents(),
    projects = useProjectsStore((s) => s.byId),
    workspaces = useWorkspacesStore((s) => s.byId);
  const idle = useSettingsStore((s) => s.settings.dashboardShowIdle),
    custom = useSettingsStore((s) => s.settings.workspaceStatuses),
    update = useSettingsStore((s) => s.updateSettings);
  const [search, find] = useState(""),
    [project, setProject] = useState<string[]>([]),
    [status, setStatus] = useState<string[]>([]),
    [pr, setPR] = useState<string[]>([]),
    [now, tick] = useState(Date.now);
  const [dismissed, dismiss] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem("hk-dismissed-agents") || "{}");
    } catch {
      return {};
    }
  });
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === "hk-dismissed-agents")
        try {
          dismiss(JSON.parse(e.newValue || "{}"));
        } catch { }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const rows = (query.data ?? []).filter((a) => {
    const w = workspaces[a.workspaceId];
    const reviewStatus = w?.review
      ? w.review.isDraft
        ? "Draft"
        : w.review.state
      : "No review";
    return (
      w &&
      dismissed[a.id] !== a.updatedAt &&
      (!project.length || project.includes(w.projectId)) &&
      (!status.length || status.includes(w.workspaceStatus || "todo")) &&
      (!pr.length || pr.includes(reviewStatus)) &&
      [a.title, a.provider, w.displayName, projects[w.projectId]?.displayName]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase())
    );
  });
  return (
    <main className="board-page">
      <header>
        <h1>Agents</h1><span className="text-[11px] text-muted-foreground">{rows.length} total</span>
        {!location.search.includes("popout=dashboard") && (
          <button aria-label="Pop out" className="ml-auto"
            onClick={() => {
              const popup = () =>
                window.open(
                  "/?popout=dashboard#screen=dashboard",
                  "hunklo-dashboard",
                );
              if (!nativeWindow) popup();
              else void api("dashboard/popout").catch(reportError);
            }}
          >
            <ExternalLink size={14} />
          </button>
        )}
      </header>
      <div className="activity-toolbar">
        <label className="board-search"><Search size={14} /><input
          aria-label="Search agents"
          placeholder="Search agents…"
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        </label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button><Filter size={12} /> Filter</button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <BoardFilter
              label="Project"
              options={Object.values(projects).map((p) => [p.id, p.displayName])}
              selected={project}
              set={setProject}
            />
            <BoardFilter
              label="Workspace status"
              options={statuses(
                custom,
                Object.values(workspaces).map((w) => w.workspaceStatus),
              ).map((s) => [s, statusName(s)])}
              selected={status}
              set={setStatus}
            />
            <BoardFilter
              label="PR / MR status"
              options={["Open", "Draft", "Merged", "Closed", "No review"].map(
                (s) => [s, s],
              )}
              selected={pr}
              set={setPR}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <label>
          <Checkbox
            checked={idle}
            onCheckedChange={(checked) =>
              void update({ dashboardShowIdle: checked === true }).catch(
                reportError,
              )
            }
          />{" "}
          Show idle agents
        </label>
      </div>
      {(project.length > 0 ||
        status.length > 0 ||
        pr.length > 0 ||
        !!search) && (
          <div className="activity-toolbar">
            {rows.length} agents{" "}
            {project.map((id) => (
              <button
                key={id}
                onClick={() => setProject(project.filter((p) => p !== id))}
              >
                {projects[id]?.displayName} ×
              </button>
            ))}
            {status.map((id) => (
              <button
                key={id}
                onClick={() => setStatus(status.filter((p) => p !== id))}
              >
                {statusName(id)} ×
              </button>
            ))}
            {pr.map((id) => (
              <button key={id} onClick={() => setPR(pr.filter((p) => p !== id))}>
                {id} ×
              </button>
            ))}
            <button
              onClick={() => {
                setProject([]);
                setPR([]);
                setStatus([]);
                find("");
              }}
            >
              Clear all filters
            </button>
          </div>
        )}
      {query.isError && <p role="alert">{String(query.error)}</p>}
      <div className="agent-board">
        {["Needs You", "Working", "Done", ...(idle ? ["Idle"] : [])].map(
          (name) => (
            <Lane
              key={name}
              title={name}
              rows={rows.filter((a) => lane(a, now) === name)}
              render={(a) => {
                const open = () => openTarget(a.workspaceId, "chat:" + a.id);
                const question = !!a.approvalId && a.approvalKind === "question";
                const minutes = Math.max(0, Math.floor((now - Date.parse(a.updatedAt)) / 60000));
                return (
                  <article key={a.id} className={question
                    ? "group mb-1.5 flex w-full flex-col gap-1.5 rounded-lg border border-agent-question/40 bg-agent-question/[0.06] p-2.5 text-left transition-colors hover:border-agent-question/60 hover:bg-agent-question/10"
                    : "agent-card"} data-row-id={a.id}>
                    {question ? (
                      <button type="button" onClick={open} className="flex w-full flex-col gap-1.5 text-left focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        <span className="flex w-full items-center gap-1.5">
                          <AgentIcon agent={a.provider} className="shrink-0" />
                          <span className="truncate text-[12.5px] font-semibold text-foreground">{a.title}</span>
                        </span>
                        <span className="flex w-full items-start gap-1 rounded-md bg-agent-question/15 px-1.5 py-1 text-[11px] text-agent-question-text ring-1 ring-inset ring-agent-question/25">
                          <MessageCircleQuestion aria-hidden="true" className="mt-px size-3 shrink-0 text-agent-question" />
                          <span className="line-clamp-2">{a.preview}</span>
                        </span>
                      </button>
                    ) : (
                      <>
                        <button className="agent-title" onClick={open}>
                          <AgentIcon agent={a.provider} />
                          {a.title}
                          <span className="ml-auto"><AgentStateDot status={a.approvalId ? "needs" : a.status} /></span>
                        </button>
                        <p>{a.preview}</p>
                        {a.approvalId && (
                          <ApprovalButtons
                            id={a.approvalId}
                            question={false}
                            open={open}
                          />
                        )}
                      </>
                    )}
                    {!!a.children?.length && (
                      <details>
                        <summary>
                          Show {a.children.length} child{" "}
                          {a.children.length === 1 ? "agent" : "agents"}
                        </summary>
                        {a.children.map((c) => (
                          <p key={c.id}>
                            {c.name} · {c.status}
                          </p>
                        ))}
                      </details>
                    )}
                    {question ? (
                      <button type="button" onClick={open} className="flex w-full items-center gap-2 rounded-md text-left text-[11px] text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        <span aria-label={projects[workspaces[a.workspaceId].projectId]?.displayName} className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-muted-foreground/10 text-muted-foreground transition-colors group-hover:text-foreground">
                          <FolderGit2 className="size-3" />
                        </span>
                        <span className="truncate">{workspaces[a.workspaceId].displayName}</span>
                        <span className="ml-auto shrink-0 pl-1 tabular-nums">{minutes}m</span>
                      </button>
                    ) : (
                      <>
                        <small><WorkspaceLabel id={a.workspaceId} /> · {minutes}m</small>
                        <button
                          className="agent-dismiss"
                          aria-label={"Dismiss " + a.title}
                          onClick={() => {
                            const next = { ...dismissed, [a.id]: a.updatedAt };
                            dismiss(next);
                            localStorage.setItem(
                              "hk-dismissed-agents",
                              JSON.stringify(next),
                            );
                          }}
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                  </article>
                );
              }}
            />
          ),
        )}
      </div>
    </main>
  );
}
