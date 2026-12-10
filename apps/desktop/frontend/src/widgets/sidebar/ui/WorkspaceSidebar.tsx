import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { SidebarProject } from "./SidebarProject";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { ChatRow } from "./ChatRow";
import { useWorkerIndex } from "../../../shared/api/orchestration";
import { useReviewCardRef } from "../../../pages/tasks/visible";
import { memo, useMemo, useCallback, useState, useRef, useEffect, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  useDndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, arrayMove, verticalListSortingStrategy } from "@dnd-kit/sortable";
import {
  ChevronDown,
  Workflow,
  Moon,
  Bell,
  SlidersHorizontal,
  Folder,
  Plus,
  Check as CheckIcon,
  CheckCheck,
  X as FailedIcon,
  Clock3,
  GitBranch,
} from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { apply, currentLayout, loadLayout, makeTab, useTabsStore } from "../../../entities/workspace-layout/model/tabs-store";
import type { Thread } from "../../../entities/session/model/types";
import { api } from "../../../shared/api/client";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { workspaceStatusDefinitions } from "../../../entities/workspace/model/workspace-statuses";
import { AddProjectMenu } from "./AddProjectMenu";
import { updateProject, updateWorkspace, wakeWorkspaces } from "../../../shared/api/workspaces";
import { commandRegistry, runCommand } from "../../../shared/commands/app-commands";
import { routedThreadId, useRouterStore } from "../../../shared/router/hash-router";
import { changeActivity, useActivity, useUnread, type Activity } from "../../../shared/api/activity";
import { SidebarActivityInbox } from "./SidebarActivityInbox";
import { Hint } from "../../../shared/ui/Hint";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import { SidebarPermission } from "./SidebarPermission";
import { Tooltip, TooltipTrigger } from "../../../shared/ui/tooltip";
import { WorkspacePreview } from "./WorkspacePreview";
import { sidebarState, SidebarStatus, statusPriority } from "./SidebarStatus";
import { SidebarNav, SidebarToolbar } from "./SidebarNavigation";
import { DiffStat } from "../../../shared/ui/DiffStat";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem as Check,
  DropdownMenuItem as Item,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuSeparator,
} from "../../../shared/ui/dropdown-menu";
import {
  buildSidebarRows,
  compareWorkspaces,
  defaultFilters,
  groupingOptions,
  workspaceGroup,
  selectRange,
  visibilityOptions,
  type Collapse,
  type Filters,
  type Row,
} from "../model/sidebar-rows";
import { EditWorkspaceDetails, displayName } from "./EditWorkspaceDetails";
import { WorkspaceMenu, openWorkspace, reportError } from "./WorkspaceMenu";
import { SidebarViewport } from "./SidebarViewport";
import {
  collectProjectBlocks,
  computeProjectDragPreview,
  reorderProjectIds,
  type ProjectDragPlacement,
} from "../model/project-drag";

function shortAge(stamp: string, now: number) {
  const minutes = Math.floor((now - Date.parse(stamp)) / 60000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return msg("now");
  if (minutes < 60) return minutes + msg("m");
  if (minutes < 1440) return Math.floor(minutes / 60) + msg("h");
  return Math.floor(minutes / 1440) + msg("d");
}

function usePreference<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem("sidebar." + key) ?? "null");
      if (Array.isArray(initial)) return Array.isArray(parsed) ? parsed : initial;
      return parsed && typeof parsed === "object" ? { ...initial, ...parsed } : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("sidebar." + key, JSON.stringify(value));
    } catch {}
  }, [key, value]);
  return [value, set] as const;
}
function SidebarDropIndicator({ edge }: { edge: "top" | "bottom" }) {
  return (
    <div
      role="presentation"
      className={
        "pointer-events-none absolute left-3 right-2 z-30 flex h-3 items-center " +
        (edge === "top" ? "top-0 -translate-y-1/2" : "bottom-0 translate-y-1/2")
      }
    >
      <span className="size-1.5 shrink-0 rounded-full bg-worktree-sidebar-ring shadow-[0_0_0_2px_var(--worktree-sidebar)]" />
      <span className="h-0.5 flex-1 rounded-full bg-worktree-sidebar-ring shadow-[0_0_0_2px_var(--worktree-sidebar)]" />
      <span className="size-1.5 shrink-0 rounded-full bg-worktree-sidebar-ring shadow-[0_0_0_2px_var(--worktree-sidebar)]" />
    </div>
  );
}

const SortRow = memo(function SortRow({
  id,
  children,
  disabled = false,
  projectDragging = false,
  isProjectRow = false,
  indicator = null,
}: {
  id: string;
  children: ReactNode;
  disabled?: boolean;
  projectDragging?: boolean;
  isProjectRow?: boolean;
  indicator?: "top" | "bottom" | null;
}) {
  const observe = useReviewCardRef(id);
  const { setNodeRef, listeners, isDragging, transform, transition } = useSortable({ id, disabled });
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      setNodeRef(el);
      observe(el);
    },
    [setNodeRef, observe],
  );
  const appliedTransform = projectDragging
    ? undefined
    : transform
      ? `translate3d(0, ${Math.round(transform.y)}px, 0)`
      : undefined;
  const appliedTransition = projectDragging
    ? undefined
    : transition || undefined;
  return (
    <div
      ref={ref}
      {...listeners}
      data-project-dragging={isProjectRow && isDragging ? "true" : undefined}
      className={
        "ws-sort-row relative" +
        (isProjectRow && isDragging
          ? " mx-1 rounded-md bg-worktree-sidebar-accent/80 ring-1 ring-worktree-sidebar-ring/40 shadow-md scale-[1.01]"
          : "")
      }
      style={{
        opacity: !isProjectRow && isDragging ? 0.35 : 1,
        transform: appliedTransform,
        transition: appliedTransition,
        willChange: !projectDragging && transform ? "transform" : undefined,
      }}
    >
      {indicator ? <SidebarDropIndicator edge={indicator} /> : null}
      {children}
    </div>
  );
});

function SidebarDragOverlay() {
  const { activeNode } = useDndContext();
  const preview = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !activeNode) return;
      const clone = activeNode.cloneNode(true) as HTMLElement;
      clone.style.opacity = "";
      clone.style.transform = "";
      clone.style.transition = "";
      clone.removeAttribute("data-project-dragging");
      for (const child of clone.querySelectorAll("[id], [data-card], [aria-describedby]")) {
        child.removeAttribute("id");
        child.removeAttribute("data-card");
        child.removeAttribute("aria-describedby");
      }
      element.replaceChildren(clone);
    },
    [activeNode],
  );
  return (
    <DragOverlay dropAnimation={null} zIndex={999}>
      {activeNode && <div ref={preview} className="ws-overlay" aria-hidden="true" inert />}
    </DragOverlay>
  );
}
const createWorkspace = () => runCommand("new-workspace");
const slotLabels: Record<string, string> = { branch: "Branch", diff: "Changed lines", status: "Status", links: "Linked items", comment: "Comment", chats: "Chats" };
const slotsDefault = ["branch", "diff", "status", "links", "comment", "chats"];
export const WorkspaceSidebar = memo(function WorkspaceSidebar() {
  const language = useLanguage();
  const workers = useWorkerIndex();
  const { data: agents } = useProvidersQuery();
  const cacheTtl=useSettingsStore(s=>s.settings.promptCacheTimerEnabled?s.settings.promptCacheTtlMs:0);
  const defaultProvider = useSettingsStore(s => s.settings.provider);
  const unread = useUnread();
  const activity = useActivity();
  const permissions = useMemo(() => {
    const groups = new Map<string, Activity[]>();
    for (const item of activity.data ?? []) {
      if (item.kind !== "approval" || item.resolvedAt) continue;
      const group = groups.get(item.workspaceId) ?? [];
      group.push(item);
      groups.set(item.workspaceId, group);
    }
    return groups;
  }, [activity.data]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const workerIds = useMemo(() => new Set(workers.data?.map((worker) => worker.threadId)), [workers.data]);
  const catalogLoaded = useProjectsStore((s) => s.loaded);
  const projectMap = useProjectsStore((s) => s.byId);
  const catalog = useWorkspacesStore((s) => s.byId);
  const threads = useThreadsStore((s) => s.threadsById);
  const { workspaceStates, projectStates } = useMemo(() => {
    const unreadFinished = new Set(Object.values(threads)
      .filter(t => !t.archived && t.status === "completed" && t.unread).map(t => t.workspaceId));
    const workspaceStates = new Map<string, string>();
    const projectStates = new Map<string, string>();
    for (const w of Object.values(catalog)) {
      if (w.isArchived || w.isSleeping) continue;
      const state = sidebarState(w.status, w.isUnread || unreadFinished.has(w.id));
      workspaceStates.set(w.id, state);
      if (statusPriority(state) > statusPriority(projectStates.get(w.projectId))) projectStates.set(w.projectId, state);
    }
    return { workspaceStates, projectStates };
  }, [catalog, threads]);
  const route = useRouterStore((s) => s.route);
  const currentThread = useThreadsStore((s) => s.activeThreadId);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const linkedThreadId = routedThreadId(route);
  const current = route.screen === "workspaces"
    ? route.workspaceId ||
      (linkedThreadId && threads[linkedThreadId]?.workspaceId) ||
      Object.values(catalog).find((w) => w.isMain && w.path === activeRepo)?.id ||
      ""
    : "";
  const sessionWorkspaceId = current || Object.values(catalog).find(w => w.path === activeRepo && !w.isArchived)?.id
    || Object.values(catalog).find(w => !w.isArchived)?.id;
  const currentWorkspace = catalog[current];
  const currentProject = currentWorkspace && projectMap[currentWorkspace.projectId];
  const revealUnavailable = route.screen !== "workspaces" ? msg("This page has no workspace to reveal")
    : !currentWorkspace ? msg("No workspace is open")
    : currentWorkspace.isArchived ? msg("The current workspace is archived")
    : !currentProject || currentProject.hiddenAt ? msg("The current project is hidden")
    : undefined;
  const projects = useMemo(() => Object.values(projectMap), [projectMap]);
  const boardStatuses = useSettingsStore((s) => s.settings.workspaceBoardStatuses);
  const statuses = useMemo(() => workspaceStatusDefinitions(
    { workspaceBoardStatuses: boardStatuses },
    Object.values(catalog).map((w) => w.workspaceStatus),
  ).filter((status) => !status.hidden), [boardStatuses, catalog]);
  const [filters, setFilters] = usePreference<Filters>("filters", defaultFilters);
  const [collapse, setCollapse] = usePreference<Collapse>("collapse", { sleeping: true });
  const [slots, setSlots] = usePreference("slots", slotsDefault);
  const [selection, setSelection] = useState<string[]>([]);
  const [focus, setFocus] = useState<{ id: string; reveal?: boolean }>({ id: "" });
  const anchor = useRef("");
  const [rename, setRename] = useState("");
  const [details, setDetails] = useState("");
  const [sidebarBody, setSidebarBody] = useState<"workspaces" | "activity">("workspaces");
  const [projectDrag, setProjectDrag] = useState<{
    activeProjectId: string;
    targetProjectId: string | null;
    placement: ProjectDragPlacement | null;
    blockHeights: Map<string, number>;
  } | null>(null);
  const projectDragRef = useRef(projectDrag);
  projectDragRef.current = projectDrag;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const tabsByWorktree = useTabsStore((s) => s.tabsByWorktree);
  useEffect(() => {
    for (const w of Object.values(catalog)) if (!w.isArchived) void loadLayout(w.id).catch(() => undefined);
  }, [catalog]);
  const openChats = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(tabsByWorktree).map(([id, tabs]) => [
          id,
          new Set(tabs.filter((t) => t.contentType === "agent-session").map((t) => t.entityId)),
        ]),
      ),
    [tabsByWorktree],
  );
  const rows = useMemo(
    () =>
      !catalogLoaded || collapse.projects
        ? []
        : buildSidebarRows(
            projects,
            Object.values(catalog),
            Object.values(threads),
            filters,
            collapse,
            openChats,
            statuses,
          ).filter((r) => r.key !== "projects"),
    [projects, catalog, catalogLoaded, threads, filters, collapse, openChats, statuses],
  );
  const order = useMemo(() => rows.filter((r) => r.type === "workspace").map((r) => r.key), [rows]);
  const sortable = useMemo(
    () => rows.filter((r) => r.type === "workspace" || r.type === "project").map((r) => r.key),
    [rows],
  );
  const dragPreview = useMemo(
    () =>
      computeProjectDragPreview({
        rows,
        activeProjectId: projectDrag?.activeProjectId ?? null,
        targetProjectId: projectDrag?.targetProjectId ?? null,
        placement: projectDrag?.placement ?? null,
        blockHeights: projectDrag?.blockHeights,
      }),
    [rows, projectDrag],
  );
  useEffect(() => {
    document.documentElement.toggleAttribute(
      "data-worktree-sidebar-pointer-dragging",
      projectDrag !== null,
    );
    const prevCursor = document.body.style.cursor;
    if (projectDrag !== null) {
      document.body.style.cursor = "grabbing";
    }
    return () => {
      document.documentElement.removeAttribute(
        "data-worktree-sidebar-pointer-dragging",
      );
      document.body.style.cursor = prevCursor;
    };
  }, [projectDrag]);

  function measureProjectBlockHeights() {
    const heights = new Map<string, number>();
    const blocks = collectProjectBlocks(rows);
    for (const block of blocks) {
      let total = 0;
      for (const key of block.rowKeys) {
        const el = document.querySelector<HTMLElement>(
          '[data-row="' + CSS.escape(key) + '"]',
        );
        if (el) total += el.getBoundingClientRect().height;
      }
      if (total > 0) heights.set(block.projectId, total);
    }
    return heights;
  }

  function resolveTargetProject(
    overId: string | null,
    activeCenterY: number | null,
    overRect: { top: number; height: number } | null,
  ): { targetProjectId: string | null; placement: ProjectDragPlacement | null } {
    if (!overId) return { targetProjectId: null, placement: null };
    const targetProjectId = projectMap[overId]
      ? overId
      : (catalog[overId]?.projectId ?? null);
    if (!targetProjectId) return { targetProjectId: null, placement: null };
    let midpoint = overRect ? overRect.top + overRect.height / 2 : null;
    const blocks = collectProjectBlocks(rows);
    const block = blocks.find((b) => b.projectId === targetProjectId);
    if (block && block.rowKeys.length > 0) {
      const firstEl = document.querySelector<HTMLElement>(
        '[data-row="' + CSS.escape(block.rowKeys[0]) + '"]',
      );
      const lastEl = document.querySelector<HTMLElement>(
        '[data-row="' + CSS.escape(block.rowKeys[block.rowKeys.length - 1]) + '"]',
      );
      if (firstEl && lastEl) {
        const top = firstEl.getBoundingClientRect().top;
        const bottom = lastEl.getBoundingClientRect().bottom;
        midpoint = (top + bottom) / 2;
      }
    }
    const placement: ProjectDragPlacement =
      activeCenterY !== null && midpoint !== null && activeCenterY >= midpoint
        ? "after"
        : "before";
    return { targetProjectId, placement };
  }

  function handleDragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    if (!projectMap[id]) return;
    setProjectDrag({
      activeProjectId: id,
      targetProjectId: null,
      placement: null,
      blockHeights: measureProjectBlockHeights(),
    });
  }

  function updateProjectDragPosition(event: DragMoveEvent | DragOverEvent) {
    const currentDrag = projectDragRef.current;
    if (!currentDrag) return;
    const overId = event.over ? String(event.over.id) : null;
    const translated = event.active.rect.current.translated;
    const activeCenterY = translated
      ? translated.top + translated.height / 2
      : null;
    const { targetProjectId, placement } = resolveTargetProject(
      overId,
      activeCenterY,
      event.over?.rect ?? null,
    );
    if (
      currentDrag.targetProjectId === targetProjectId &&
      currentDrag.placement === placement
    ) {
      return;
    }
    setProjectDrag((prev) =>
      prev ? { ...prev, targetProjectId, placement } : null,
    );
  }

  function handleDragCancel() {
    setProjectDrag(null);
  }
  const toggle = useCallback(
    (key: string) => {
      setCollapse((previous) => ({ ...previous, [key]: !(previous[key] ?? key === "sleeping") }));
    },
    [setCollapse],
  );
  function foldAll(value: boolean) {
    setCollapse(
      Object.fromEntries(
        [
          "pinned",
          "projects",
          "sleeping",
          ...projects.map((p) => p.id),
          ...projects.flatMap(p => p.projectGroupId ? ["group:" + p.projectGroupId] : []),
          ...Object.keys(catalog).map((id) => "children:" + id),
          ...Object.values(catalog).map((w) => workspaceGroup(w, filters.group, statuses).key).filter(Boolean),
        ].map((k) => [k, value]),
      ),
    );
  }
  async function drop({ active, over }: DragEndEvent) {
    const activeProjectDrag = projectDragRef.current;
    setProjectDrag(null);
    if (!over) return;
    const a = String(active.id),
      b = String(over.id);
    if (projectMap[a]) {
      const targetId =
        activeProjectDrag?.targetProjectId ??
        (projectMap[b] ? b : catalog[b]?.projectId ?? null);
      if (!targetId || targetId === a) return;
      const sorted = [...projects].sort(
        (x, y) => x.sortOrder - y.sortOrder || x.addedAt.localeCompare(y.addedAt),
      );
      const placement: ProjectDragPlacement =
        activeProjectDrag?.placement ??
        (sorted.indexOf(projectMap[a]) < sorted.indexOf(projectMap[targetId])
          ? "after"
          : "before");
      const nextIds = reorderProjectIds(
        sorted.map((p) => p.id),
        a,
        targetId,
        placement,
      );
      for (const [i, id] of nextIds.entries()) {
        const p = projectMap[id];
        if (p && p.sortOrder !== i) await updateProject(p.id, { sortOrder: i });
      }
      return;
    }
    if (active.id === over.id) return;
    if (
      catalog[a] &&
      catalog[b] &&
      !catalog[a].isMain &&
      !catalog[b].isMain &&
      catalog[a].projectId === catalog[b].projectId &&
      workspaceGroup(catalog[a], filters.group, statuses).key === workspaceGroup(catalog[b], filters.group, statuses).key &&
      catalog[a].parentId === catalog[b].parentId
    ) {
      const sorted = Object.values(catalog)
        .filter((w) => w.projectId === catalog[a].projectId && !w.isArchived)
        .sort(compareWorkspaces);
      const ordered = arrayMove(sorted, sorted.indexOf(catalog[a]), sorted.indexOf(catalog[b]));
      for (const [i, w] of ordered.entries())
        if (w.manualOrder !== i) await updateWorkspace(w.id, { manualOrder: i });
    }
  }
  const select = useCallback(
    (w: Workspace, e: Pick<React.MouseEvent, "shiftKey" | "metaKey" | "ctrlKey">) => {
      if (e.shiftKey) setSelection(selectRange(order, anchor.current, w.id));
      else if (e.metaKey || e.ctrlKey) {
        setSelection((prev) => (prev.includes(w.id) ? prev.filter((id) => id !== w.id) : [...prev, w.id]));
        anchor.current = w.id;
      } else {
        useWorkspaceStore.getState().setWorkspaceBoardOpen(false);
        setSelection([w.id]);
        anchor.current = w.id;
        setFocus({ id: "" });
        const chat = Object.values(threads)
          .filter((t) => t.workspaceId === w.id && !t.archived && openChats[w.id]?.has(t.id))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        openWorkspace(w.id, chat?.id);
        if (!chat && !w.isSleeping && !w.isArchived && !w.prunable && w.setupState !== "creating" && !useWorkspaceStore.getState().creatingDefaultChat.includes(w.id)) {
          useWorkspaceStore.getState().setCreatingDefaultChat(w.id, true);
          void loadLayout(w.id)
            .then(async () => {
              const layout = currentLayout(w.id);
              if (!layout || layout.tabs.length > 0) return;
              const provider = useSettingsStore.getState().settings.provider;
              const created = await api<Thread>("chat/create", {
                workspaceId: w.id,
                title: "New chat",
                provider,
              });
              const tab = {
                ...makeTab(w.id, layout.activeGroupId, "agent-session", created.id, created.title),
                agentSessionAgent: provider,
              };
              apply(w.id, { type: "open", tab });
              const currentRoute = useRouterStore.getState().route;
              if (currentRoute.screen === "workspaces" && currentRoute.workspaceId === w.id) {
                useRouterStore.getState().navigate(
                  { screen: "workspaces", workspaceId: w.id, tabId: tab.id },
                  { replace: true },
                );
              }
            })
            .catch(reportError)
            .finally(() => {
              useWorkspaceStore.getState().setCreatingDefaultChat(w.id, false);
            });
        }
      }
    },
    [order, threads, openChats],
  );
  useEffect(() => {
    function stepWorkspace(event: Event) {
      const step = (event as CustomEvent<-1 | 1>).detail;
      if (!order.length || (step !== -1 && step !== 1)) return;
      const index = route.screen === "workspaces" ? order.indexOf(current) : -1;
      const next = index === -1
        ? (step === 1 ? 0 : order.length - 1)
        : (index + step + order.length) % order.length;
      select(catalog[order[next]], { shiftKey: false, metaKey: false, ctrlKey: false });
    }

    window.addEventListener("workspace-sidebar-step", stepWorkspace);
    return () => window.removeEventListener("workspace-sidebar-step", stepWorkspace);
  }, [catalog, current, order, route.screen, select]);
  const create = commandRegistry.get("new-workspace") ? createWorkspace : undefined;
  const render = useCallback(
    (row: Row) => {
      switch (row.type) {
        case "section-header":
          return (
            <div className="ws-section flex h-10 pt-2 items-center justify-between gap-1.5 bg-worktree-sidebar px-2 text-xs font-semibold text-muted-foreground/80">
              <button
                className="flex h-full flex-1 items-center gap-1 pl-1 text-left"
                onClick={() => toggle(row.key)}
                aria-expanded={!(collapse[row.key] ?? row.key === "sleeping")}
              >
                {["pinned", "projects", "sleeping"].includes(row.key) ? msg(row.name) : row.name}
                <span className="pointer-events-none flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground">
                  <ChevronDown
                    className={
                      "size-3.5 transition-transform motion-reduce:transition-none" +
                      ((collapse[row.key] ?? row.key === "sleeping") ? " -rotate-90" : "")
                    }
                  />
                </span>
                {row.count !== undefined && " · " + row.count}
              </button>
            </div>
          );
        case "project": {
          const p = row.project;
          const isProjectDragging = projectDrag !== null;
          return (
            <SortRow
              id={p.id}
              isProjectRow
              projectDragging={isProjectDragging}
              indicator={
                dragPreview.indicator?.rowKey === p.id
                  ? dragPreview.indicator.edge
                  : null
              }
            >
              <SidebarProject
                project={p}
                count={row.count}
                status={projectStates.get(p.id)}
                projects={projects}
                collapsed={!!collapse[p.id]}
                toggle={() => toggle(p.id)}
                canCreate={!!create}
                hide={() =>
                  setFilters((previous) => ({
                    ...previous,
                    hiddenProjects: [...new Set([...previous.hiddenProjects, p.id])],
                  }))
                }
              />
            </SortRow>
          );
        }
        case "empty": {
          const indicator =
            dragPreview.indicator?.rowKey === row.key
              ? dragPreview.indicator.edge
              : null;
          return (
            <div className="ws-empty ws-sort-row relative">
              {indicator ? <SidebarDropIndicator edge={indicator} /> : null}
              {msg(row.name)}
            </div>
          );
        }
        case "workspace": {
          const w = row.workspace;
          const isProjectDragging = projectDrag !== null;
          const showBranchAsName =
            slots.includes("branch") &&
            w.branch &&
            w.isMain &&
            w.displayName === projectMap[w.projectId]?.displayName;
          const name = displayName(showBranchAsName ? w.branch! : w.displayName);
          return (
            <SortRow
              id={w.id}
              disabled={!!rename || w.isMain || (!!filters.sort && filters.sort !== "manual")}
              projectDragging={isProjectDragging}
              indicator={
                dragPreview.indicator?.rowKey === w.id
                  ? dragPreview.indicator.edge
                  : null
              }
            >
              <WorkspaceMenu
                workspace={w}
                selected={selection}
                agents={agents}
                select={() => {
                  if (!selection.includes(w.id)) setSelection([w.id]);
                }}
                edit={() => setDetails(w.id)}
              >
                <div
                  className="ws-card"
                  data-worktree-card-active={
                    current === w.id && route.screen === "workspaces" ? "primary" : undefined
                  }
                  data-worktree-card-selected={selection.includes(w.id) || undefined}
                  style={{ marginInlineStart: 26 + Math.min(row.depth, 4) * 12 }}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div
                        data-card={w.id}
                        role="button"
                        tabIndex={0}
                        aria-label={w.displayName}
                        className="cursor-pointer rounded-md outline-none focus-visible:ring-1"
                        onClick={(e) => {
                          if (!rename) select(w, e);
                        }}
                        onDoubleClick={() => {
                          if (!rename) setDetails(w.id);
                        }}
                        onKeyDown={(e) => {
                          if (rename || e.target !== e.currentTarget) return;
                          if (e.key === "Enter") select(w, e);
                          else if (e.key === "F2") setRename(w.id);
                          else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                            const next =
                              order[
                                Math.max(
                                  0,
                                  Math.min(
                                    order.length - 1,
                                    order.indexOf(w.id) + (e.key === "ArrowDown" ? 1 : -1),
                                  ),
                                )
                              ];
                            setFocus({ id: next });
                            setSelection([next]);
                          } else return;
                          e.preventDefault();
                        }}
                      >
                        <div className="ws-title flex min-w-0 items-center gap-1.5 text-xs">
                          {w.isSleeping ? <Moon size={11} /> : <SidebarStatus state={workspaceStates.get(w.id)} />}
                          {rename === w.id ? (
                            <input
                              autoFocus
                              aria-label={msg("Workspace name")}
                              defaultValue={w.displayName}
                              onFocus={(e) => e.target.select()}
                              onBlur={() => setRename("")}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === "Escape") {
                                  e.stopPropagation();
                                  const name = displayName(e.currentTarget.value.trim());
                                  if (e.key === "Enter" && name && name !== w.displayName)
                                    void updateWorkspace(w.id, { displayName: name }).catch(reportError);
                                  setRename("");
                                }
                              }}
                            />
                          ) : (
                            <span
                              className={w.isUnread ? "unread truncate font-semibold" : "truncate"}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                setRename(w.id);
                              }}
                            >
                              {name}
                            </span>
                          )}
                          <span className="ws-kind" data-worktree={!w.isMain && w.kind === "worktree" || undefined}>
                            {w.isMain ? msg("main folder") : w.kind === "worktree" ? msg("worktree") : msg("Folder")}
                          </span>
                          {slots.includes("diff") && !!(w.added || w.deleted) && (
                            <DiffStat added={w.added} deleted={w.deleted} />
                          )}
                          <time
                            className="ml-auto shrink-0 text-2xs text-muted-foreground"
                            dateTime={w.lastActivityAt}
                          >
                            {shortAge(w.lastActivityAt, now)}
                          </time>
                        </div>
                        <div className="ws-meta flex flex-wrap items-center gap-1 pl-[19px] text-2xs text-muted-foreground empty:hidden">
                          {w.isMain && slots.includes("branch") && <><span className="inline-flex min-w-0 max-w-full items-center gap-1"><Folder size={11} /><code className="truncate">{w.path}</code></span></>}
                          {slots.includes("branch") && w.branch && !showBranchAsName && name !== w.branch && (
                            <>
                              <GitBranch size={11} />
                              <code className="min-w-0 max-w-full truncate">
                                {w.branch.replace(/^hunklo\//, "")}
                              </code>
                            </>
                          )}
                          {slots.includes("status") && w.workspaceStatus &&
                            <small aria-label={msg("Workspace status: ") + w.workspaceStatus}>{statuses.find((status) => status.id === w.workspaceStatus)?.label ?? w.workspaceStatus}</small>}
                          {slots.includes("links") && w.review && (
                            <small aria-label={w.review.state} className="inline-flex items-center gap-0.5">
                              {w.review.provider === "GitLab" ? "!" : "#"}
                              {w.review.number}
                              {w.review.isDraft && msg(" Draft")}
                              {w.review.checks?.failed ? (
                                <>
                                  <FailedIcon size={11} className="text-destructive" />
                                  {w.review.checks.failed}
                                </>
                              ) : w.review.checks?.pending ? (
                                <Clock3 size={11} />
                              ) : w.review.checks?.passed ? (
                                <CheckIcon size={11} className="text-status-success" />
                              ) : null}
                            </small>
                          )}
                          {row.childCount > 0 && (
                            <button
                              type="button"
                              className="inline-flex min-h-4 items-center gap-1 rounded-sm bg-worktree-sidebar-accent px-1 tabular-nums"
                              aria-label={
                                collapse["children:" + w.id] ? msg("Show child workspaces") : msg("Hide child workspaces")
                              }
                              aria-expanded={!collapse["children:" + w.id]}
                              onPointerDown={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggle("children:" + w.id);
                              }}
                            >
                              <Workflow className="size-2.5" />
                              {row.childCount}
                              <ChevronDown
                                className={
                                  "size-2.5 shrink-0 transition-transform motion-reduce:transition-none" +
                                  (collapse["children:" + w.id] ? " -rotate-90" : "")
                                }
                              />
                            </button>
                          )}
                          {slots.includes("links") &&
                            w.linkedItems
                              ?.filter((l) => !/review|pull|merge|^(pr|mr)$/i.test(l.type))
                              .map((l) => (
                                <small key={l.provider + (l.identifier || l.number)}>
                                  {l.identifier || l.provider + " #" + l.number}
                                </small>
                              ))}
                        </div>
                        {slots.includes("comment") && w.comment && <div className="ws-comment">{w.comment}</div>}
                      </div>
                    </TooltipTrigger>
                    <WorkspacePreview workspace={w} threads={row.threads} name={name} />
                  </Tooltip>
                  {w.isSleeping && <div className="ws-wake-actions" onPointerDown={e => e.stopPropagation()}>
                    <button className="ws-wake" onClick={() => void wakeWorkspaces([w.id]).catch(reportError)}>{msg("Wake up")}</button>
                    {!w.isMain && w.kind === "worktree" && <button onClick={() => openCleanup("archive", [w.id])}>{msg("Archive")}</button>}
                  </div>}
                  {permissions.get(w.id)?.map(item => (
                    <SidebarPermission key={item.id} item={item} agentName={agents?.find(agent => agent.id === item.provider)?.name} />
                  ))}
                  {slots.includes("chats") && row.threads.length > 0 && (
                    <div className="ws-chats">
                      {row.threads.map((thread) => (
                        <ChatRow
                          key={thread.id}
                          thread={thread}
                          provider={thread.provider || defaultProvider}
                          agentName={agents?.find((agent) => agent.id === (thread.provider || defaultProvider))?.name}
                          current={
                            route.screen === "workspaces" && current === w.id && thread.id === currentThread
                          }
                          worker={workerIds.has(thread.id)}
                          cacheMinutes={cacheTtl && agents?.find(agent=>agent.id===thread.provider)?.kind==="claude" && thread.status==="completed" && thread.lastTurnEndedAt ? Math.max(0,Math.ceil((Date.parse(thread.lastTurnEndedAt)+cacheTtl-now)/60000)) : 0}
                          age={shortAge(thread.updatedAt, now)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </WorkspaceMenu>
            </SortRow>
          );
        }
      }
    },
    [
      permissions,
      projectStates,
      workspaceStates,
      language,
      agents,
      defaultProvider,
      cacheTtl,
      collapse,
      create,
      current,
      currentThread,
      dragPreview,
      filters.sort,
      now,
      order,
      projectDrag,
      projectMap,
      projects,
      rename,
      route.screen,
      select,
      selection,
      setFilters,
      slots,
      statuses,
      toggle,
      workerIds,
    ],
  );
  function reveal() {
    const workspace = currentWorkspace;
    if (!workspace || revealUnavailable) return;
    setSidebarBody("workspaces");
    if (!order.includes(current)) {
      const project = projectMap[workspace.projectId];
      const query = filters.query.trim().toLowerCase();
      const names = [
        workspace.displayName,
        workspace.branch,
        [project?.displayName, project?.projectGroupName].filter(Boolean).join(" "),
      ];
      setFilters((previous) => ({
        ...previous,
        query: names.some((name) => name?.toLowerCase().includes(query)) ? previous.query : "",
        hiddenProjects: previous.hiddenProjects.filter((id) => id !== workspace.projectId),
        hidden: previous.hidden.filter((filter) => {
          if (filter === "sleeping") return !workspace.isSleeping;
          if (filter === "primary") return !workspace.isMain;
          if (filter === "detached") return Boolean(workspace.branch) || workspace.kind === "folder";
          return filter !== workspace.creationSource;
        }),
      }));
      setCollapse((previous) => {
        const expanded: Collapse = { ...previous, projects: false, [workspace.projectId]: false };
        if (project?.projectGroupId) expanded["group:" + project.projectGroupId] = false;
        if (workspace.isSleeping) expanded.sleeping = false;
        const group = workspaceGroup(workspace, filters.group, statuses).key;
        if (group) expanded[group] = false;
        const seen = new Set<string>();
        let member: Workspace | undefined = workspace;
        while (member && !seen.has(member.id)) {
          seen.add(member.id);
          if (member.isPinned) expanded.pinned = false;
          if (!member.parentId) break;
          expanded["children:" + member.parentId] = false;
          member = catalog[member.parentId];
        }
        return expanded;
      });
    }
    setFocus({ id: current, reveal: true });
  }
  const activeFilters =
    filters.hidden.length + filters.hiddenProjects.length + Number(!!filters.query.trim());
  const activityOpen = sidebarBody === "activity";
  return (
    <aside
      className="ws-sidebar flex min-h-0 flex-1 flex-col bg-worktree-sidebar text-worktree-sidebar-foreground"
      aria-label={msg("Workspace sidebar")}
    >
      <SidebarNav unread={unread} workspaceId={sessionWorkspaceId} />
      <header className="ws-heading">
        {activityOpen ? (
          <span className="ws-heading-title">{msg("Activity")}</span>
        ) : (
          <Hint label={collapse.projects ? msg("Expand projects") : msg("Collapse projects")}>
            <button
              className="ws-heading-toggle"
              aria-expanded={!collapse.projects}
              onClick={() => toggle("projects")}
            >
              <ChevronDown size={14} className={collapse.projects ? "-rotate-90" : ""} />
              {filters.group && filters.group !== "project" ? msg("Workspaces") : msg("Projects")}
            </button>
          </Hint>
        )}
        <Hint label={msg("View activity")}>
          <button
            aria-label={msg("View activity")}
            aria-pressed={activityOpen}
            onClick={() => setSidebarBody((currentBody) => (currentBody === "activity" ? "workspaces" : "activity"))}
          >
            <Bell size={14} />
          </button>
        </Hint>
        {activityOpen ? (
          <Hint label={msg("Mark all read")}>
            <button
              aria-label={msg("Mark all read")}
              disabled={unread === 0}
              onClick={() => void changeActivity("read-all")}
            >
              <CheckCheck size={14} />
            </button>
          </Hint>
        ) : (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button aria-label={msg("Filter workspace visibility")}>
                  <SlidersHorizontal size={14} />
                  {activeFilters || ""}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <div className="border-b border-border p-1.5">
                  <input
                    aria-label={msg("Filter workspaces")}
                    placeholder={msg("Filter workspaces")}
                    value={filters.query}
                    onKeyDown={(e) => {
                      if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation();
                    }}
                    onChange={(e) => setFilters({ ...filters, query: e.target.value })}
                    className="w-full rounded-md bg-muted px-2 py-1 text-xs outline-none"
                  />
                </div>
                <DropdownMenuLabel>{msg("Show")}</DropdownMenuLabel>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{msg("Projects")}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {projects.map((p) => (
                      <Check
                        key={p.id}
                        checked={!filters.hiddenProjects.includes(p.id)}
                        onCheckedChange={(v) =>
                          setFilters({
                            ...filters,
                            hiddenProjects: v
                              ? filters.hiddenProjects.filter((id) => id !== p.id)
                              : [...filters.hiddenProjects, p.id],
                          })
                        }
                      >
                        {p.displayName}
                      </Check>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                {(Object.keys(visibilityOptions) as (keyof typeof visibilityOptions)[]).map((k) => (
                  <Check
                    key={k}
                    checked={!filters.hidden.includes(k)}
                    onCheckedChange={(v) =>
                      setFilters({
                        ...filters,
                        hidden: v ? filters.hidden.filter((f) => f !== k) : [...filters.hidden, k],
                      })
                    }
                  >
                    {msg(visibilityOptions[k])}
                  </Check>
                ))}
                <Item onSelect={() => setFilters({ ...filters, ...defaultFilters })}>{msg("Clear")}</Item>
                <DropdownMenuSeparator />
                <Item onSelect={() => foldAll(true)}>{msg("Collapse all")}</Item>
                <Item onSelect={() => foldAll(false)}>{msg("Expand all")}</Item>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{msg("Show on workspace cards")}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {slotsDefault.map(key => <Check key={key} checked={slots.includes(key)} onCheckedChange={enabled => setSlots(current => enabled ? [...new Set([...current,key])] : current.filter(item => item !== key))}>
                      {msg(slotLabels[key])}
                    </Check>)}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{msg("Group by")}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {(Object.keys(groupingOptions) as (keyof typeof groupingOptions)[]).map((group) => (
                      <Check
                        key={group}
                        checked={(filters.group ?? "project") === group}
                        onSelect={() => setFilters({ ...filters, group })}
                      >
                        {msg(groupingOptions[group])}
                      </Check>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuLabel>{msg("Sort workspaces")}</DropdownMenuLabel>
                {(["manual", "name", "activity", "agent"] as const).map((mode) => (
                  <Check
                    key={mode}
                    checked={(filters.sort ?? "manual") === mode}
                    onSelect={() => setFilters({ ...filters, sort: mode })}
                  >
                    {msg({ manual: "Manual order", name: "Name", activity: "Last activity", agent: "Agent activity" }[mode])}
                  </Check>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <AddProjectMenu />
            {create && (
              <Hint label={msg("New workspace")}>
                <button aria-label={msg("New workspace")} onClick={create}>
                  <Plus size={14} strokeWidth={2.25} />
                </button>
              </Hint>
            )}
          </>
        )}
      </header>
      {activityOpen ? (
        <SidebarActivityInbox />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragOver={updateProjectDragPosition}
          onDragMove={updateProjectDragPosition}
          onDragCancel={handleDragCancel}
          onDragEnd={(e) => void drop(e).catch(reportError)}
        >
          <SortableContext items={sortable} strategy={verticalListSortingStrategy}>
            <SidebarViewport rows={rows} focus={focus} render={render} />
          </SortableContext>
          <SidebarDragOverlay />
        </DndContext>
      )}
      <SidebarToolbar create={create} reveal={reveal} revealUnavailable={revealUnavailable} />
      {catalog[details] && (
        <EditWorkspaceDetails key={details} workspace={catalog[details]} close={() => setDetails("")} />
      )}
    </aside>
  );
});
