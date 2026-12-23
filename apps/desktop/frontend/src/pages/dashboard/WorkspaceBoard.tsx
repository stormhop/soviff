import { msg } from "../../shared/i18n/use-translate";
import { Pin, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useActiveSpace } from "../../entities/space/model/spaces";
import { SpaceSelect } from "../../entities/space/ui/SpaceSelect";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { preloadTabs, useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { workspaceStatusLabel, workspaceStatusDefinitions, workspaceStatusId, type WorkspaceBoardStatus } from "../../entities/workspace/model/workspace-statuses";
import { statusColor, WorkspaceStatusIcon } from "../../entities/workspace/ui/WorkspaceStatusIcon";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { reportError, useAgents, type Agent } from "../../shared/api/activity";
import { updateWorkspace } from "../../shared/api/workspaces";
import { readCommandContext } from "../../shared/commands/app-commands";
import { openNewWorkspace } from "../../shared/commands/new-workspace";
import { useRouterStore } from "../../shared/router/hash-router";
import { Button } from "../../shared/ui/button";
import { Hint } from "../../shared/ui/Hint";
import { RailPageHeader, RailPageSearchInput, RailPageToolbar } from "../rail-page/RailPage";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { selectRange } from "../../widgets/sidebar/model/sidebar-rows";
import { EditWorkspaceDetails } from "../../widgets/sidebar/ui/EditWorkspaceDetails";
import { openWorkspace } from "../../widgets/sidebar/ui/WorkspaceMenu";
import { BoardViewport } from "./BoardViewport";
import { WorkspaceBoardCard, workspaceBoardTitle } from "./WorkspaceBoardCard";
import {
  WorkspaceBoardFilter,
  WorkspaceBoardSettings,
  type BoardFilters,
} from "./WorkspaceBoardControls";
import "./workspace-board.css";

const dragType = "application/x-soviff-workspace";
const filterKey = "soviff.workspaceBoardFilters";
const defaultFilters: BoardFilters = { hiddenProjectIds: [], showPrimary: false, showSleeping: true, sort: "activity" };
const keyOf = (workspace: Workspace) => workspace.id;
const manualOrder = (a: Workspace, b: Workspace) =>
  (a.manualOrder ?? a.sortOrder) - (b.manualOrder ?? b.sortOrder) || a.id.localeCompare(b.id);
const emptyAgents: Agent[] = [];
function closeBoard() {
  const router = useRouterStore.getState();
  if (router.route.screen === "workspace-board") router.goBack();
  else useWorkspaceStore.getState().setWorkspaceBoardOpen(false);
}

function clampColumnWidth(width: number) {
  return Math.max(220, Math.min(560, width));
}

function StatusLane({
  status, rows, activeDrop, canCreate, width, onDragOver, onDragLeave, onDrop, resize, resizeStart, render,
}: {
  status: WorkspaceBoardStatus;
  rows: Workspace[];
  activeDrop: boolean;
  canCreate: boolean;
  width: number;
  onDragOver: (event: DragEvent) => void;
  onDragLeave: (event: DragEvent) => void;
  onDrop: (event: DragEvent) => void;
  resize: (width: number) => void;
  resizeStart: (event: PointerEvent<HTMLDivElement>) => void;
  render: (workspace: Workspace) => ReactNode;
}) {
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState<string>();
  const create = () => openNewWorkspace("", "", "", "", "", status.id);

  return (
    <section
      className="workspace-board-lane"
      data-state={status.label}
      data-drop-target={activeDrop || undefined}
      style={{ "--status-color": statusColor(status) } as CSSProperties}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="workspace-board-lane-header">
        <h2><WorkspaceStatusIcon status={status} /><span className="truncate">{workspaceStatusLabel(status)}</span><small>{rows.length}</small></h2>
        {canCreate && (
          <Hint label={msg("Create workspace in ") + workspaceStatusLabel(status)}>
            <button type="button" className="board-icon-button" aria-label={msg("Create workspace in ") + workspaceStatusLabel(status)} onClick={create}>
              <Plus size={14} />
            </button>
          </Hint>
        )}
      </div>
      <div className="workspace-board-lane-scroll scrollbar-sleek" ref={setScroll}
        onFocusCapture={(event) => setFocused(event.target.closest<HTMLElement>("[data-row-id]")?.dataset.rowId)}>
        {!rows.length && <div className="workspace-board-empty">{msg("Empty")}</div>}
        <VirtualizedList rows={rows} activeRowKey={focused} revealOnce getRowKey={keyOf}
          renderRow={render} scrollElement={scroll} estimateRowHeightPx={76} />
      </div>
      <div
        className="board-column-resize"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={msg("Resize ") + workspaceStatusLabel(status) + msg(" column")}
        aria-valuemin={220}
        aria-valuemax={560}
        aria-valuenow={width}
        onPointerDown={resizeStart}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          resize(width + (event.key === "ArrowRight" ? 16 : -16));
        }}
      />
    </section>
  );
}

export function WorkspaceBoard() {
  const catalog = useWorkspacesStore((s) => s.byId);
  const projectMap = useProjectsStore((s) => s.byId);
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const route = useRouterStore((s) => s.route);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const tabMap = useTabsStore((s) => s.tabsByWorktree);
  const agentsQuery = useAgents();
  const [query, search] = useState("");
  const [now, setNow] = useState(Date.now);
  const [selected, select] = useState<string[]>([]);
  const [details, setDetails] = useState("");
  const [dropTarget, setDropTarget] = useState("");
  const [resizingWidth, setResizingWidth] = useState<number>();
  const anchor = useRef("");
  const [filters, setFilters] = useState<BoardFilters>(() => {
    try {
      return { ...defaultFilters, ...JSON.parse(localStorage.getItem(filterKey) || "{}") };
    } catch {
      return defaultFilters;
    }
  });
  const space = useActiveSpace()?.id;
  const projects = useMemo(() => Object.values(projectMap).filter((project) => !project.hiddenAt), [projectMap]);
  useEffect(() => select([]), [space]);
  const visible = useMemo(() =>
    Object.values(catalog).filter((w) => !w.isArchived && projectMap[w.projectId] && !projectMap[w.projectId].hiddenAt),
    [catalog, projectMap],
  );
  useEffect(() => {
    void preloadTabs();
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    function onEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const context = readCommandContext();
      if (context.dialogOpen || context.paletteOpen) return;
      event.preventDefault();
      closeBoard();
    }
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, []);
  const agents = useMemo(() => {
    const byId = new Map(agentsQuery.data?.map((agent) => [agent.id, agent]));
    const workspaces = new Map<string, Agent[]>();
    for (const [id, tabs] of Object.entries(tabMap)) {
      const sessionIds = new Set(tabs.filter((tab) => tab.contentType === "agent-session").map((tab) => tab.entityId));
      if (sessionIds.size) workspaces.set(id, [...sessionIds].flatMap((thread) => {
        const agent = byId.get(thread);
        return agent ? [agent] : [];
      }));
    }
    return workspaces;
  }, [agentsQuery.data, tabMap]);
  const allStatuses = workspaceStatusDefinitions(settings, visible.map((workspace) => workspace.workspaceStatus));
  const statuses = allStatuses.filter((status) => !status.hidden);
  const grouped = new Map(statuses.map((status) => [status.id, [] as Workspace[]]));
  const term = query.trim().toLowerCase();
  const compareName = (a: Workspace, b: Workspace) => workspaceBoardTitle(a, projectMap[a.projectId])
    .localeCompare(workspaceBoardTitle(b, projectMap[b.projectId]), undefined, { numeric: true });
  for (const w of visible) {
    if (space && projectMap[w.projectId].spaceId !== space) continue;
    if (filters.hiddenProjectIds.includes(w.projectId) || (!filters.showPrimary && w.isMain && !agents.get(w.id)?.length) || (!filters.showSleeping && w.isSleeping)) continue;
    if (term && ![w.displayName, w.branch, w.comment, projectMap[w.projectId].displayName,
      ...(agents.get(w.id)?.map((agent) => agent.title) ?? []),
    ].join(" ").toLowerCase().includes(term)) continue;
    grouped.get(workspaceStatusId(w.workspaceStatus, statuses))?.push(w);
  }
  for (const rows of grouped.values()) {
    rows.sort(filters.sort === "manual" ? manualOrder : (a, b) =>
      Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) ||
      (filters.sort === "activity" ? b.lastActivityAt.localeCompare(a.lastActivityAt) : 0) || compareName(a, b));
  }

  function storeFilters(filters: BoardFilters) {
    setFilters(filters);
    try { localStorage.setItem(filterKey, JSON.stringify(filters)); } catch {}
  }

  function open(id: string, thread?: string) {
    useWorkspaceStore.getState().setWorkspaceBoardOpen(false);
    openWorkspace(id, thread);
  }

  function choose(event: MouseEvent, id: string, rows: Workspace[]) {
    if (event.shiftKey) select(selectRange(rows.map(keyOf), anchor.current, id));
    else if (event.metaKey || event.ctrlKey) {
      select((ids) => ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id]);
      anchor.current = id;
    } else open(id);
  }

  function startDrag(event: DragEvent, id: string) {
    if (event.target instanceof Element && event.target.closest(".board-agent-row, .board-agents-toggle")) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(dragType, JSON.stringify(selected.includes(id) ? selected : [id]));
  }

  function hoverDrop(event: DragEvent, target: string) {
    if (!event.dataTransfer.types.includes(dragType)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTarget(target);
  }

  function leaveDrop(event: DragEvent) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDropTarget("");
  }

  async function drop(event: DragEvent, status?: string) {
    const data = event.dataTransfer.getData(dragType);
    if (!data) return;
    event.preventDefault();
    setDropTarget("");
    let ids: unknown;
    try { ids = JSON.parse(data); } catch { return; }
    if (!Array.isArray(ids)) return;
    const rows = [...new Set(ids)].flatMap((id) =>
      typeof id === "string" && catalog[id] && !catalog[id].isArchived ? [catalog[id]] : []);
    if (!status) {
      await Promise.all(rows.filter((w) => !w.isPinned).map((w) => updateWorkspace(w.id, { isPinned: true })));
      return;
    }
    if (filters.sort === "manual" && rows.length) {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-row-id]") : null;
      if (target?.dataset.rowId && ids.includes(target.dataset.rowId)) return;
      const lane = visible.filter((w) => !ids.includes(w.id) && workspaceStatusId(w.workspaceStatus, statuses) === status)
        .sort(manualOrder);
      const targetIndex = lane.findIndex((w) => w.id === target?.dataset.rowId);
      const bounds = target?.getBoundingClientRect();
      const after = bounds && event.clientY > bounds.top + bounds.height / 2;
      lane.splice(targetIndex < 0 ? lane.length : targetIndex + Number(Boolean(after)), 0, ...rows);
      await Promise.all(lane.map((w, index) => {
        const statusChanged = workspaceStatusId(w.workspaceStatus, statuses) !== status;
        if (w.manualOrder === index && !statusChanged) return;
        return updateWorkspace(w.id, { manualOrder: index, ...(statusChanged && { workspaceStatus: status }) });
      }));
      return;
    }
    await Promise.all(rows.filter((w) => workspaceStatusId(w.workspaceStatus, statuses) !== status)
      .map((w) => updateWorkspace(w.id, { workspaceStatus: status })));
  }

  const width = resizingWidth ?? clampColumnWidth(settings.workspaceBoardColumnWidth || 308);
  function saveWidth(next: number) {
    void updateSettings({ workspaceBoardColumnWidth: clampColumnWidth(next) }).catch(reportError);
  }

  function startResize(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const start = event.clientX;
    const handle = event.currentTarget;
    const base = Math.round(handle.closest(".workspace-board-lane")?.getBoundingClientRect().width ?? width);
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();

    function moveResize(event: globalThis.PointerEvent) {
      setResizingWidth(clampColumnWidth(base + event.clientX - start));
    }
    function finishResize(event: globalThis.PointerEvent) {
      if (event.type === "pointerup") saveWidth(base + event.clientX - start);
      setResizingWidth(undefined);
      handle.removeEventListener("pointermove", moveResize);
      handle.removeEventListener("lostpointercapture", finishResize);
      handle.removeEventListener("pointerup", finishResize);
    }
    handle.addEventListener("pointermove", moveResize);
    handle.addEventListener("lostpointercapture", finishResize);
    handle.addEventListener("pointerup", finishResize);
  }

  return (
    <section className="@container/rail-page rail-page board-page workspace-board" aria-label={msg("Workspace board")}>
      <RailPageHeader title={msg("Workspace board")}>
        <WorkspaceBoardSettings all={allStatuses} save={(workspaceBoardStatuses) => void updateSettings({ workspaceBoardStatuses }).catch(reportError)} />
        <Hint label={msg("Close workspace board")}>
          <Button size="icon-toolbar" variant="ghost-muted" aria-label={msg("Close workspace board")} onClick={closeBoard}>
            <X />
          </Button>
        </Hint>
      </RailPageHeader>
      <RailPageToolbar
        start={selected.length > 1 ? <span className="board-selection-count self-center">{selected.length}{msg(" selected")}</span> : undefined}
        end={
          <>
            <SpaceSelect />
            <WorkspaceBoardFilter projects={space ? projects.filter((project) => project.spaceId === space) : projects} filters={filters} set={storeFilters} />
            <RailPageSearchInput
              value={query}
              onChange={search}
              onClear={() => search("")}
              placeholder={msg("Search workspaces…")}
              ariaLabel={msg("Search workspaces")}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !query) return;
                event.stopPropagation();
                search("");
              }}
            />
          </>
        }
      />
      <div
        className="workspace-board-pin-target"
        data-workspace-pin-drop-target=""
        data-drop-target={dropTarget === "pinned" || undefined}
        onDragOver={(event) => hoverDrop(event, "pinned")}
        onDragLeave={leaveDrop}
        onDrop={(event) => void drop(event).catch(reportError)}
      >
        <Pin size={14} /><strong>{msg("Pinned")}</strong><span>{msg("Drop here to pin without changing status.")}</span>
      </div>
      {agentsQuery.isError && <p className="px-3 text-xs text-destructive" role="alert">{msg("Agent status could not be loaded.")}</p>}
      <BoardViewport label={msg("Workspace status columns")} fit={resizingWidth === undefined && !settings.workspaceBoardColumnWidth} gridStyle={{ "--board-column-width": width + "px" } as CSSProperties}>
        {statuses.map((status) => {
          const rows = grouped.get(status.id) ?? [];
          return (
            <StatusLane
              key={status.id}
              status={status}
              rows={rows}
              activeDrop={dropTarget === status.id}
              canCreate={projects.some((project) => project.kind === "git")}
              width={width}
              resize={saveWidth}
              resizeStart={startResize}
              onDragOver={(event) => hoverDrop(event, status.id)}
              onDragLeave={leaveDrop}
              onDrop={(event) => void drop(event, status.id).catch(reportError)}
              render={(workspace) => (
                <WorkspaceBoardCard
                  key={workspace.id}
                  workspace={workspace}
                  project={projectMap[workspace.projectId]}
                  agents={agents.get(workspace.id) ?? emptyAgents}
                  active={route.screen === "workspaces" && (route.workspaceId
                    ? route.workspaceId === workspace.id : workspace.isMain && workspace.path === activeRepo)}
                  selected={selected}
                  now={now}
                  open={open}
                  onClick={(event) => choose(event, workspace.id, rows)}
                  onSelect={() => { if (!selected.includes(workspace.id)) select([workspace.id]); }}
                  onEdit={() => setDetails(workspace.id)}
                  onDragStart={(event) => startDrag(event, workspace.id)}
                  onDragEnd={() => setDropTarget("")}
                />
              )}
            />
          );
        })}
      </BoardViewport>
      {catalog[details] && <EditWorkspaceDetails workspace={catalog[details]} close={() => setDetails("")} />}
    </section>
  );
}
