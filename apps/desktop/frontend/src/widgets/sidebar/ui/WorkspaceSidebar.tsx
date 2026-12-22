import { useShallow } from "zustand/react/shallow";
import { WorkspaceKind } from "./WorkspaceKind";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { SidebarProject } from "./SidebarProject";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { AgentListToggle } from "./AgentListToggle";
import { ChatRow } from "./ChatRow";
import { useWorkerIndex } from "../../../shared/api/orchestration";
import { useReviewCardRef } from "../../../pages/tasks/visible";
import { memo, useMemo, useCallback, useState, useRef, useEffect, useLayoutEffect, type ReactNode } from "react";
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
  type Modifier,
} from "@dnd-kit/core";
import { SortableContext, useSortable, arrayMove, verticalListSortingStrategy } from "@dnd-kit/sortable";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronDown,
  House,
  Folder,
  Workflow,
  Moon,
  Search,
  X,
  Check as CheckIcon,
  CheckCheck,
  X as FailedIcon,
  Clock3,
  GitBranch,
  GitPullRequest,
} from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useThreadList } from "../../../entities/session/model/thread-list";
import { apply, currentLayout, loadLayout, makeTab, preloadSidebarTabs, useTabsStore } from "../../../entities/workspace-layout/model/tabs-store";
import type { Thread } from "../../../entities/session/model/types";
import { api } from "../../../shared/api/client";
import type { HostedReview, Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { workspaceStatusDefinitions, workspaceStatusLabel } from "../../../entities/workspace/model/workspace-statuses";
import { ShellTitlebar } from "../../app-shell/ui/ShellChrome";
import { relativeTime } from "../../../shared/lib/relative-time";
import { reorderProjects, updateWorkspace, wakeWorkspaces } from "../../../shared/api/workspaces";
import { commandRegistry } from "../../../shared/commands/app-commands";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { routedThreadId, useRouterStore } from "../../../shared/router/hash-router";
import { changeActivity, useUnread } from "../../../shared/api/activity";
import { SidebarActivityInbox } from "./SidebarActivityInbox";
import { Hint } from "../../../shared/ui/Hint";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import { SidebarPermissions, useSidebarPermissions } from "./SidebarPermission";
import { Tooltip, TooltipTrigger } from "../../../shared/ui/tooltip";
import { WorkspacePreview } from "./WorkspacePreview";
import { sidebarState, SidebarStatus, statusPriority } from "./SidebarStatus";
import { SidebarNav } from "./SidebarNavigation";
import { SidebarRail, readSidebarPanel, saveSidebarPanel, type SidebarPanel } from "./SidebarRail";
import { SidebarChats } from "./SidebarChats";
import { AddProjectMenu } from "./AddProjectMenu";
import { WorkspaceFilters, slotsDefault } from "./WorkspaceFilters";
import {
  buildSidebarRows,
  compareWorkspaces,
  defaultFilters,
  workspaceGroup,
  selectRange,
  type Collapse,
  type Filters,
  type Row,
} from "../model/sidebar-rows";
import { displayName } from "../../../entities/workspace/model/workspace-name";
import { EditWorkspaceDetails } from "./EditWorkspaceDetails";
import { WorkspaceMenu, openWorkspace, reportError } from "./WorkspaceMenu";
import { SidebarViewport } from "./SidebarViewport";
import {
  collectProjectBlocks,
  computeProjectDragPreview,
  projectDropBoundary,
  reorderProjectIds,
  type ProjectDragPlacement,
} from "../model/project-drag";

function SidebarReview({ review, compact }: { review: HostedReview; compact?: boolean }) {
  const checks = review.checks;
  return (
    <small
      aria-label={review.state}
      data-passed={(!!checks?.passed && !checks.failed && !checks.pending) || undefined}
      className="ws-review inline-flex items-center gap-0.5"
    >
      {compact && <GitPullRequest size={12} />}
      {review.provider === "GitLab" ? "!" : "#"}
      {review.number}
      {review.isDraft && msg(" Draft")}
      {checks?.failed ? (
        <>
          <FailedIcon size={11} className="text-destructive" />
          {checks.failed}
        </>
      ) : checks?.pending ? (
        <Clock3 size={11} />
      ) : checks?.passed ? (
        <CheckIcon size={11} className="text-status-success" />
      ) : null}
    </small>
  );
}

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
        "pointer-events-none absolute inset-x-1 z-30 flex h-3 items-center " +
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
  const observe = useReviewCardRef(isProjectRow ? undefined : id);
  const { setNodeRef, listeners, isDragging, transform, transition } = useSortable({ id, disabled });
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      setNodeRef(el);
      const release = observe(el);
      return () => {
        setNodeRef(null);
        release?.();
      };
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
      className="ws-sort-row relative"
      style={{
        opacity: !isProjectRow && isDragging ? 0.35 : undefined,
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

const projectDragModifiers: Modifier[] = [({ transform }) => ({ ...transform, x: 0 })];

function SidebarDragOverlay({ project }: { project?: Project }) {
  const { activeNode } = useDndContext();
  const preview = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !activeNode) return;
      const clone = activeNode.cloneNode(true) as HTMLElement;
      clone.style.opacity = "";
      clone.style.transform = "";
      clone.style.transition = "";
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
    <DragOverlay
      dropAnimation={null}
      modifiers={project ? projectDragModifiers : undefined}
      style={{ pointerEvents: "none" }}
      zIndex={999}
    >
      {project ? (
        <div className="ws-project-overlay" aria-hidden="true" inert>
          <ProjectBadge project={project} sidebar className="ws-project-badge" />
          <span className="truncate">{project.displayName}</span>
        </div>
      ) : activeNode && <div ref={preview} className="ws-overlay" aria-hidden="true" inert />}
    </DragOverlay>
  );
}
const createWorkspace = () => openNewWorkspace();
const selectWorkerIds = (workers: { threadId: string }[]) => workers.map(worker => worker.threadId);
export const WorkspaceSidebar = memo(function WorkspaceSidebar({ homeWorkspaceId }: { homeWorkspaceId?: string }) {
  const language = useLanguage();
  const workers = useWorkerIndex(selectWorkerIds);
  const { data: agents } = useProvidersQuery();
  const cacheTtl = useSettingsStore((s) => (s.settings.promptCacheTimerEnabled ? s.settings.promptCacheTtlMs : 0));
  const defaultProvider = useSettingsStore((s) => s.settings.provider);
  const unread = useUnread();
  const workerIds = useMemo(() => new Set(workers.data), [workers.data]);
  const catalogLoaded = useProjectsStore((s) => s.loaded);
  const projectMap = useProjectsStore((s) => s.byId);
  const catalog = useWorkspacesStore((s) => s.byId);
  const { threads, now } = useThreadList();
  const { workspaceStates, projectStates } = useMemo(() => {
    const unreadWorkspaces = new Set(
      Object.values(threads)
        .filter((t) => !t.archived && t.unread)
        .map((t) => t.workspaceId),
    );
    const workspaceStates = new Map<string, string>();
    const projectStates = new Map<string, string>();
    for (const w of Object.values(catalog)) {
      if (w.isArchived || w.isSleeping) continue;
      const state = sidebarState(w.status, w.isUnread || unreadWorkspaces.has(w.id));
      workspaceStates.set(w.id, state);
      if (statusPriority(state) > statusPriority(projectStates.get(w.projectId)))
        projectStates.set(w.projectId, state);
    }
    return { workspaceStates, projectStates };
  }, [catalog, threads]);
  const route = useRouterStore((s) => s.route);
  const currentThread = useThreadsStore((s) => routedThreadId(route) || s.activeThreadId);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const linkedThreadId = routedThreadId(route);
  const current =
    route.screen === "workspaces"
      ? route.workspaceId ||
        (linkedThreadId && threads[linkedThreadId]?.workspaceId) ||
        Object.values(catalog).find((w) => w.isMain && w.path === activeRepo)?.id ||
        ""
      : "";
  const { permissions, permissionKey, visibleRequests, waiting } = useSidebarPermissions(current);
  const lastWorkspace = useRef("");
  useEffect(() => {
    if (current) lastWorkspace.current = current;
  }, [current]);
  const routed = "workspaceId" in route && route.workspaceId;
  const sessionWorkspaceId =
    homeWorkspaceId ||
    current ||
    (routed && catalog[routed] && !catalog[routed].isArchived && routed) ||
    (catalog[lastWorkspace.current] && !catalog[lastWorkspace.current].isArchived && lastWorkspace.current) ||
    Object.values(catalog).find((w) => w.path === activeRepo && !w.isArchived)?.id ||
    Object.values(catalog).find((w) => !w.isArchived)?.id;
  const currentWorkspace = catalog[current];
  const currentProject = currentWorkspace && projectMap[currentWorkspace.projectId];
  const projects = useMemo(() => Object.values(projectMap), [projectMap]);
  const boardStatuses = useSettingsStore((s) => s.settings.workspaceBoardStatuses);
  const statuses = useMemo(
    () =>
      workspaceStatusDefinitions(
        { workspaceBoardStatuses: boardStatuses },
        Object.values(catalog).map((w) => w.workspaceStatus),
      ).filter((status) => !status.hidden),
    [boardStatuses, catalog],
  );
  const [filters, setFilters] = usePreference<Filters>("filters", defaultFilters);
  const [savedCollapse, setSavedCollapse] = usePreference<Collapse>("collapse", { sleeping: true });
  const searchField = useRef<HTMLInputElement>(null);
  const [filtering, setFiltering] = useState(false);
  const [searchCollapse, setSearchCollapse] = useState<Collapse>({});
  const [slots, setSlots] = usePreference("slots", slotsDefault);
  const [pinnedIds, setPinnedIds] = usePreference<string[]>("pinnedProjects", []);
  const pinned = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const compact =
    (!filters.group || filters.group === "project") &&
    (filters.view ? filters.view === "sessions" : slots.includes("chats"));
  const searching = compact && !!filters.query.trim();
  const searchVisible = compact && (filtering || !!filters.query);
  function openSearch(open: boolean) {
    setFiltering(open);
    if (open && searchField.current) {
      searchField.current.focus({ preventScroll: true });
      searchField.current.select();
    }
  }
  function clearSearch() {
    setFiltering(false);
    setSearchCollapse({});
    setFilters((prior) => ({ ...prior, query: "" }));
  }
  const setCollapse = searching ? setSearchCollapse : setSavedCollapse;
  const collapse = useMemo(
    () => (searching ? searchCollapse : { ...savedCollapse, projects: false }),
    [searching, searchCollapse, savedCollapse],
  );
  const [selection, setSelection] = useState<string[]>([]);
  const [focus, setFocus] = useState<{ id: string; reveal?: boolean }>({ id: "" });
  const anchor = useRef("");
  const [rename, setRename] = useState("");
  const [details, setDetails] = useState("");
  const panels = useSettingsStore((s) => s.settings.sidebarLayout === "panels");
  const [panel, setPanel] = useState(readSidebarPanel);
  const [inboxOpen, setInboxOpen] = useState(false);
  const sidebarBody: SidebarPanel = panels ? panel : inboxOpen ? "activity" : "workspaces";
  const projectsListed = sidebarOpen && sidebarBody === "workspaces";
  useLayoutEffect(() => useWorkspaceStore.setState({ projectsListed }), [projectsListed]);
  function setSidebarBody(next: SidebarPanel) {
    if (panels) {
      setPanel(next);
      saveSidebarPanel(next);
    } else setInboxOpen(next === "activity");
  }
  useEffect(() => {
    if (route.screen === "activity") setInboxOpen(false);
    if (route.screen === "welcome") {
      setSelection([]);
      anchor.current = "";
    }
  }, [route.screen]);
  useEffect(() => {
    if (!sidebarOpen || sidebarBody !== "workspaces") setFocus({ id: "" });
  }, [sidebarOpen, sidebarBody]);
  const [projectDrag, setProjectDrag] = useState<{
    activeProjectId: string;
    targetProjectId: string | null;
    placement: ProjectDragPlacement | null;
  } | null>(null);
  const projectDragRef = useRef(projectDrag);
  projectDragRef.current = projectDrag;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const sessions = useTabsStore(useShallow((s) =>
    Object.entries(s.tabsByWorktree).flatMap(([id, tabs]) =>
      tabs.filter((tab) => tab.contentType === "agent-session")
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .flatMap((tab) => [tab.location?.linkedWorkspaceId || id, tab.entityId]),
    ),
  ));
  useEffect(() => {
    if (!catalogLoaded) return;
    const workspaces = Object.values(useWorkspacesStore.getState().byId);
    void preloadSidebarTabs(workspaces.filter((w) => !w.isArchived).map((w) => w.id));
  }, [catalogLoaded]);
  const openChats = useMemo(() => {
    const chats: Record<string, Set<string>> = Object.create(null);
    for (let i = 0; i < sessions.length; i += 2)
      (chats[sessions[i]] ??= new Set()).add(sessions[i + 1]);
    return chats;
  }, [sessions]);
  const rows = useMemo(
    () =>
      !catalogLoaded
        ? []
        : buildSidebarRows(
            projects,
            Object.values(catalog),
            Object.values(threads),
            filters,
            collapse,
            openChats,
            statuses,
            compact ? { pinned, permissions, branches: slots.includes("branch") } : undefined,
          ).filter((r) => r.key !== "projects"),
    [
      projects,
      catalog,
      catalogLoaded,
      threads,
      filters,
      collapse,
      openChats,
      statuses,
      compact,
      pinned,
      permissions,
      slots,
    ],
  );
  const order = useMemo(
    () =>
      rows.flatMap((r) => {
        if (r.type === "workspace") return [r.key];
        if (r.type === "project" && !collapse[r.key]) return r.workspaces?.map((w) => w.id) ?? [];
        return [];
      }),
    [rows, collapse],
  );
  const step = useCallback(
    (key: string, direction: -1 | 1) => {
      const index = rows.findIndex((r) => r.key === key);
      for (let i = index + direction; i >= 0 && i < rows.length; i += direction) {
        const row = rows[i];
        if (row.type === "session" || row.type === "project" || row.type === "workspace") {
          setFocus({ id: row.key });
          return;
        }
      }
    },
    [rows],
  );
  const handleChatKey = useCallback((e: React.KeyboardEvent<HTMLButtonElement>) => {
    const id = e.currentTarget.dataset.sidebarChat!;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      step("chat:" + id, e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "ArrowLeft") {
      const owner = catalog[threads[id]?.workspaceId ?? ""];
      if (owner) setFocus({ id: owner.projectId });
    } else return;
    e.preventDefault();
  }, [catalog, step, threads]);
  const sortable = useMemo(
    () => rows.filter((r) => r.type === "workspace" || r.type === "project").map((r) => r.key),
    [rows],
  );
  const draggingProject = projectDrag !== null;
  const dragBlocks = useMemo(() => (draggingProject ? collectProjectBlocks(rows) : []), [draggingProject, rows]);
  const dragPreview = useMemo(
    () =>
      computeProjectDragPreview({
        rows,
        activeProjectId: projectDrag?.activeProjectId ?? null,
        targetProjectId: projectDrag?.targetProjectId ?? null,
        placement: projectDrag?.placement ?? null,
      }),
    [rows, projectDrag],
  );
  useEffect(() => {
    if (!draggingProject) return;
    document.documentElement.setAttribute("data-worktree-sidebar-pointer-dragging", "");
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = "grabbing";
    return () => {
      document.documentElement.removeAttribute("data-worktree-sidebar-pointer-dragging");
      document.body.style.cursor = prevCursor;
    };
  }, [draggingProject]);

  function resolveTargetProject(
    activeId: string,
    overId: string | null,
    activeCenterY: number | null,
    overRect: { top: number; height: number } | null,
  ): { targetProjectId: string | null; placement: ProjectDragPlacement | null } {
    if (!overId) return { targetProjectId: null, placement: null };
    const targetProjectId = projectMap[overId] ? overId : (catalog[overId]?.projectId ?? null);
    if (!targetProjectId) return { targetProjectId: null, placement: null };
    let midpoint = overRect ? overRect.top + overRect.height / 2 : null;
    if (compact) {
      const boundary = projectDropBoundary(dragBlocks, activeId, targetProjectId, pinned);
      if (boundary) return boundary;
    }
    const block = dragBlocks.find((b) => b.projectId === targetProjectId);
    if (block && block.rowKeys.length > 0) {
      const firstEl = document.querySelector<HTMLElement>('[data-row="' + CSS.escape(block.rowKeys[0]) + '"]');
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
      activeCenterY !== null && midpoint !== null && activeCenterY >= midpoint ? "after" : "before";
    return { targetProjectId, placement };
  }

  function handleDragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    if (!projectMap[id]) return;
    setProjectDrag({
      activeProjectId: id,
      targetProjectId: null,
      placement: null,
    });
  }

  function updateProjectDragPosition(event: DragMoveEvent | DragOverEvent) {
    const currentDrag = projectDragRef.current;
    if (!currentDrag) return;
    const overId = event.over ? String(event.over.id) : null;
    const translated = event.active.rect.current.translated;
    const activeCenterY = translated ? translated.top + translated.height / 2 : null;
    const { targetProjectId, placement } = resolveTargetProject(
      currentDrag.activeProjectId,
      overId,
      activeCenterY,
      event.over?.rect ?? null,
    );
    if (currentDrag.targetProjectId === targetProjectId && currentDrag.placement === placement) {
      return;
    }
    setProjectDrag((prev) => (prev ? { ...prev, targetProjectId, placement } : null));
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
          "sleeping",
          ...projects.map((p) => p.id),
          ...Object.keys(catalog).map((id) => "agents:" + id),
          ...projects.flatMap((p) => (p.projectGroupId ? ["group:" + p.projectGroupId] : [])),
          ...Object.keys(catalog).flatMap((id) => ["children:" + id, "chats:" + id]),
          ...Object.values(catalog)
            .map((w) => workspaceGroup(w, filters.group, statuses).key)
            .filter(Boolean),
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
      const targetId = activeProjectDrag?.targetProjectId ?? (projectMap[b] ? b : (catalog[b]?.projectId ?? null));
      if (!targetId || targetId === a) return;
      const ids = useProjectsStore.getState().ids;
      const placement =
        activeProjectDrag?.placement ?? (ids.indexOf(a) < ids.indexOf(targetId) ? "after" : "before");
      const next = reorderProjectIds(ids, a, targetId, placement, compact ? pinned : undefined);
      if (next.some((id, i) => ids[i] !== id)) await reorderProjects(next);
      return;
    }
    if (active.id === over.id) return;
    if (
      catalog[a] &&
      catalog[b] &&
      !catalog[a].isMain &&
      !catalog[b].isMain &&
      catalog[a].projectId === catalog[b].projectId &&
      workspaceGroup(catalog[a], filters.group, statuses).key ===
        workspaceGroup(catalog[b], filters.group, statuses).key &&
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
    (w: Workspace, e?: Pick<React.MouseEvent, "shiftKey" | "metaKey" | "ctrlKey">) => {
      if (e?.shiftKey) setSelection(selectRange(order, anchor.current, w.id));
      else if (e?.metaKey || e?.ctrlKey) {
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
        if (
          !chat &&
          !w.isSleeping &&
          !w.isArchived &&
          !w.pathUnavailable &&
          !w.prunable &&
          w.setupState !== "creating" &&
          !useWorkspaceStore.getState().creatingDefaultChat.includes(w.id)
        ) {
          useWorkspaceStore.getState().setCreatingDefaultChat(w.id, true);
          void loadLayout(w.id)
            .then(async () => {
              const layout = currentLayout(w.id);
              if (!layout || layout.tabs.some((tab) => !compact || tab.contentType === "agent-session")) return;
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
                useRouterStore
                  .getState()
                  .navigate({ screen: "workspaces", workspaceId: w.id, tabId: tab.id }, { replace: true });
              }
            })
            .catch(reportError)
            .finally(() => {
              useWorkspaceStore.getState().setCreatingDefaultChat(w.id, false);
            });
        }
      }
    },
    [order, threads, openChats, compact],
  );
  useEffect(() => {
    function stepWorkspace(event: Event) {
      const step = (event as CustomEvent<-1 | 1>).detail;
      if (!order.length || (step !== -1 && step !== 1)) return;
      const index = route.screen === "workspaces" ? order.indexOf(current) : -1;
      const next =
        index === -1 ? (step === 1 ? 0 : order.length - 1) : (index + step + order.length) % order.length;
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
              indicator={dragPreview.indicator?.rowKey === p.id ? dragPreview.indicator.edge : null}
            >
              <SidebarProject
                project={p}
                count={row.count}
                hasRequests={row.workspaces?.some((w) => permissions.has(w.id))}
                status={projectStates.get(p.id)}
                projects={projects}
                collapsed={!!collapse[p.id]}
                toggle={() => toggle(p.id)}
                canCreate={!!create}
                compact={compact}
                current={currentProject?.id === p.id ? current : undefined}
                agents={agents}
                pinned={compact && pinned.has(p.id)}
                pin={() =>
                  setPinnedIds((previous) =>
                    previous.includes(p.id) ? previous.filter((id) => id !== p.id) : [...previous, p.id],
                  )
                }
                expand={(id) => setCollapse(previous => ({
                  ...previous,
                  [p.id]: false,
                  ["agents:" + id]: false,
                  ["chats:" + id]: false,
                }))}
                onStep={(direction) => step(p.id, direction)}
                onEmpty={select}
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
        case "project-agents": {
          const { workspace: w, threads: sessions } = row;
          const branch = w.kind !== "folder" && slots.includes("branch") && w.branch;
          const working = sessions.some((thread) => sidebarState(thread.status) === "working");
          const name = branch || displayName(w.displayName);
          const updated = sessions.reduce((last, chat) => chat.updatedAt > last ? chat.updatedAt : last, w.lastActivityAt);
          return (
            <WorkspaceMenu
              workspace={w}
              selected={selection}
              agents={agents}
              select={() => setSelection([w.id])}
              edit={() => setDetails(w.id)}
            >
              <div className="ws-project-agents" data-workspace-card={w.id}>
                {dragPreview.indicator?.rowKey === row.key && <SidebarDropIndicator edge={dragPreview.indicator.edge} />}
                <button type="button" className="ws-branch-heading" onClick={() => openWorkspace(w.id)}>
                  {working ? <SidebarStatus state="working" /> : branch ? <GitBranch size={13} /> : <Folder size={13} />}
                  <span className="ws-chat-branch">{name}</span>
                  {w.isMain && <House size={12} role="img" aria-label={msg("main folder")} />}
                  {slots.includes("links") && w.review && <SidebarReview review={w.review} compact />}
                  <time dateTime={updated}>{relativeTime(updated, now)}</time>
                </button>
                {sessions.length > 1 && (
                  <AgentListToggle
                    threads={sessions}
                    defaultProvider={defaultProvider}
                    name={name}
                    collapsed={!!collapse[row.key]}
                    toggle={() => toggle(row.key)}
                  />
                )}
              </div>
            </WorkspaceMenu>
          );
        }
        case "permissions":
          return (
            <div className="ws-notices">
              <SidebarPermissions
                items={permissions.get(row.workspace.id)}
                agentName={(provider) => agents?.find((agent) => agent.id === provider)?.name}
              />
            </div>
          );
        case "session": {
          const { workspace: w, thread } = row;
          const provider = thread.provider || defaultProvider;
          const agent = agents?.find((a) => a.id === provider);
          const indicator = dragPreview.indicator;
          return (
            <WorkspaceMenu
              workspace={w}
              selected={selection}
              agents={agents}
              select={() => setSelection([w.id])}
              edit={() => setDetails(w.id)}
            >
              <div className="ws-session">
                {indicator?.rowKey === row.key && <SidebarDropIndicator edge={indicator.edge} />}
                <ChatRow
                  compact
                  thread={thread}
                  provider={provider}
                  profile={agent}
                  branch={row.branch}
                  workspaceEmoji={row.emoji}
                  current={!!current && thread.id === (linkedThreadId || currentThread)}
                  permissionVisible={visibleRequests.has(thread.id)}
                  worker={workerIds.has(thread.id)}
                  sleeping={w.isSleeping}
                  pinned={w.isPinned}
                  muted={thread.notificationsMuted ?? w.isMuted}
                  cacheMinutes={
                    cacheTtl && agent?.kind === "claude" && thread.status === "completed" && thread.lastTurnEndedAt
                      ? Math.max(0, Math.ceil((Date.parse(thread.lastTurnEndedAt) + cacheTtl - now) / 60000))
                      : 0
                  }
                  age={relativeTime(thread.updatedAt, now)}
                  onKeyDown={handleChatKey}
                />
              </div>
            </WorkspaceMenu>
          );
        }
        case "empty": {
          const indicator = dragPreview.indicator?.rowKey === row.key ? dragPreview.indicator.edge : null;
          return (
            <div className="ws-empty ws-sort-row relative">
              {indicator ? <SidebarDropIndicator edge={indicator} /> : null}
              {msg(row.name)}
            </div>
          );
        }
        case "workspace": {
          const w = row.workspace;
          const chatKey = "chats:" + w.id;
          const chatsFolded = row.threads.length > 1 && !!collapse[chatKey];
          const isProjectDragging = projectDrag !== null;
          const showBranchAsName =
            slots.includes("branch") &&
            w.branch &&
            w.isMain &&
            w.displayName === projectMap[w.projectId]?.displayName;
          const name = displayName(showBranchAsName ? w.branch! : w.displayName);
          const boardStatus = slots.includes("status") && w.workspaceStatus && statuses.find((item) => item.id === w.workspaceStatus);
          const statusLabel = boardStatus ? workspaceStatusLabel(boardStatus) : w.workspaceStatus;
          return (
            <SortRow
              id={w.id}
              disabled={!!rename || w.isMain || (!!filters.sort && filters.sort !== "manual")}
              projectDragging={isProjectDragging}
              indicator={dragPreview.indicator?.rowKey === w.id ? dragPreview.indicator.edge : null}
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
                  style={{ marginInlineStart: 12 + Math.min(row.depth, 4) * 8 }}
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
                          <WorkspaceKind workspace={w} />
                          <time
                            className="ml-auto shrink-0 text-2xs text-muted-foreground"
                            dateTime={w.lastActivityAt}
                          >
                            {shortAge(w.lastActivityAt, now)}
                          </time>
                        </div>
                        <div className="ws-meta flex flex-wrap items-center gap-1 pl-[19px] text-2xs text-muted-foreground empty:hidden">
                          {slots.includes("branch") && w.branch && !showBranchAsName && name !== w.branch && (
                            <>
                              <GitBranch size={11} />
                              <code className="min-w-0 max-w-full truncate">
                                {w.branch.replace(/^soviff\//, "")}
                              </code>
                            </>
                          )}
                          {slots.includes("status") && w.workspaceStatus && (
                            <small aria-label={msg("Workspace status: ") + statusLabel}>{statusLabel}</small>
                          )}
                          {slots.includes("links") && w.review && (
                            <SidebarReview review={w.review} />
                          )}
                          {row.childCount > 0 && (
                            <button
                              type="button"
                              className="inline-flex min-h-4 items-center gap-1 rounded-sm bg-worktree-sidebar-accent px-1 tabular-nums"
                              aria-label={
                                collapse["children:" + w.id]
                                  ? msg("Show child workspaces")
                                  : msg("Hide child workspaces")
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
                  {w.isSleeping && (
                    <div className="ws-wake-actions" onPointerDown={(e) => e.stopPropagation()}>
                      <button className="ws-wake" onClick={() => void wakeWorkspaces([w.id]).catch(reportError)}>
                        {msg("Wake up")}
                      </button>
                      {!w.isMain && w.kind === "worktree" && (
                        <button onClick={() => openCleanup("archive", [w.id])}>{msg("Archive")}</button>
                      )}
                    </div>
                  )}
                  <SidebarPermissions
                    items={permissions.get(w.id)}
                    agentName={(provider) => agents?.find((agent) => agent.id === provider)?.name}
                  />
                  {slots.includes("chats") && row.threads.length > 0 && (
                    <div className="ws-chats">
                      {row.threads.length > 1 && (
                        <AgentListToggle
                          threads={row.threads}
                          defaultProvider={defaultProvider}
                          name={name}
                          collapsed={chatsFolded}
                          toggle={() => toggle(chatKey)}
                        />
                      )}
                      {!chatsFolded && row.threads.map((thread) => (
                        <ChatRow
                          key={thread.id}
                          thread={thread}
                          muted={thread.notificationsMuted ?? w.isMuted}
                          provider={thread.provider || defaultProvider}
                          profile={agents?.find((agent) => agent.id === (thread.provider || defaultProvider))}
                          current={
                            route.screen === "workspaces" && thread.id === currentThread
                          }
                          permissionVisible={visibleRequests.has(thread.id)}
                          worker={workerIds.has(thread.id)}
                          cacheMinutes={
                            cacheTtl &&
                            agents?.find((agent) => agent.id === thread.provider)?.kind === "claude" &&
                            thread.status === "completed" &&
                            thread.lastTurnEndedAt
                              ? Math.max(
                                  0,
                                  Math.ceil((Date.parse(thread.lastTurnEndedAt) + cacheTtl - now) / 60000),
                                )
                              : 0
                          }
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
      visibleRequests,
      projectStates,
      workspaceStates,
      language,
      agents,
      defaultProvider,
      cacheTtl,
      collapse,
      create,
      current,
      compact,
      currentProject,
      linkedThreadId,
      pinned,
      setPinnedIds,
      setCollapse,
      step,
      handleChatKey,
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
    setSidebarBody("workspaces");
    const thread = linkedThreadId || currentThread;
    const owner = (thread && threads[thread]?.workspaceId) || current;
    const workspace = compact && current ? catalog[owner] : currentWorkspace;
    if (!workspace || workspace.isArchived || projectMap[workspace.projectId]?.hiddenAt) return;
    if (!sidebarOpen) useWorkspaceStore.getState().setSidebarOpen(true);
    setFiltering(false);
    const listKey = compact ? "agents:" + owner : "chats:" + current;
    if (!order.includes(workspace.id) || collapse[listKey] || (compact && (filters.query || filters.onlyOpen))) {
      const project = projectMap[workspace.projectId];
      const query = filters.query.trim().toLowerCase();
      const names = [
        workspace.displayName,
        workspace.branch,
        [project?.displayName, project?.projectGroupName].filter(Boolean).join(" "),
      ];
      setFilters((previous) => ({
        ...previous,
        query: !compact && names.some((name) => name?.toLowerCase().includes(query)) ? previous.query : "",
        onlyOpen: previous.onlyOpen && !!openChats[workspace.id]?.size,
        hiddenProjects: previous.hiddenProjects.filter((id) => id !== workspace.projectId),
        hidden: previous.hidden.filter((filter) => {
          if (filter === "sleeping") return !workspace.isSleeping;
          if (filter === "primary") return !workspace.isMain;
          if (filter === "detached") return Boolean(workspace.branch) || workspace.kind === "folder";
          return filter !== workspace.creationSource;
        }),
      }));
      setSavedCollapse((previous) => {
        const expanded: Collapse = { ...previous, projects: false, [workspace.projectId]: false };
        if (project?.projectGroupId) expanded["group:" + project.projectGroupId] = false;
        expanded[listKey] = false;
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
    const key = thread && openChats[owner]?.has(thread) ? "chat:" + thread : workspace.projectId;
    setFocus({ id: compact ? key : current, reveal: true });
  }
  const activeFilters =
    filters.hidden.length +
    filters.hiddenProjects.length +
    Number(!!filters.query.trim()) +
    Number(!!(compact && filters.onlyOpen));
  const activityOpen = sidebarBody === "activity";
  const expanded = rows.some(row =>
    (row.type === "project" && row.count > 0 && !collapse[row.key]) ||
    (row.type === "section-header" && !(collapse[row.key] ?? row.key === "sleeping")) ||
    (row.type === "workspace" && ((row.childCount && !collapse["children:" + row.key]) ||
      (row.threads.length > 1 && !collapse["chats:" + row.key]))),
  );
  const foldLabel = expanded ? msg("Collapse all") : msg("Expand all");

  function showProjects() {
    useWorkspaceStore.getState().setWorkspaceBoardOpen(false);
    reveal();
    if (route.screen !== "workspaces" && route.screen !== "welcome") {
      useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: sessionWorkspaceId });
    }
  }

  const catalogPanel = (
    <div className="ws-catalog">
      {sidebarBody === "chats" ? (
        <SidebarChats
          threads={threads}
          now={now}
          workerIds={workerIds}
          current={current ? linkedThreadId || currentThread : ""}
        />
      ) : activityOpen ? (
        <>
          <header className="ws-heading">
            {!panels && <Hint label={msg("Back to projects")}>
              <button aria-label={msg("Back to projects")} onClick={() => setSidebarBody("workspaces")}>
                <X size={14} />
              </button>
            </Hint>}
            <span className="ws-heading-title">{msg("Activity inbox")}</span>
            <Hint label={msg("Mark all read")}>
              <button
                aria-label={msg("Mark all read")}
                disabled={unread === 0}
                onClick={() => void changeActivity("read-all")}
              >
                <CheckCheck size={14} />
              </button>
            </Hint>
          </header>
          <SidebarActivityInbox />
        </>
      ) : (
        <>
          <header className="ws-heading ws-projects-heading">
            <h2 className="ws-heading-title">
              <button type="button" onClick={showProjects}>{msg("Projects")}</button>
            </h2>
            <WorkspaceFilters
              compact={compact}
              filters={filters}
              setFilters={setFilters}
              slots={slots}
              setSlots={setSlots}
              projects={projects}
              filtered={activeFilters > 0}
              foldAll={foldAll}
              showActivity={route.screen === "activity" ? undefined : () => setSidebarBody("activity")}
              search={openSearch}
            />
            <Hint label={foldLabel}>
              <button type="button" aria-label={foldLabel} onClick={() => foldAll(expanded)}>
                {expanded ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
              </button>
            </Hint>
            <AddProjectMenu create={create} />
          </header>
          {searchVisible ? (
            <div className="ws-filter-summary ws-list-search">
              <Search size={13} />
              <input
                ref={searchField}
                autoFocus={filtering}
                aria-label={msg("Filter workspaces")}
                placeholder={msg("Project, branch or session")}
                value={filters.query}
                onChange={(event) => {
                  setSearchCollapse({});
                  setFilters({ ...filters, query: event.target.value });
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    clearSearch();
                  } else if (event.key === "ArrowDown" || event.key === "Enter") {
                    event.preventDefault();
                    const first =
                      rows.find((row) => row.type === "session") ?? rows.find((row) => row.type === "project");
                    if (first) setFocus({ id: first.key });
                  }
                }}
              />
              <button type="button" aria-label={msg("Clear filters")} onClick={clearSearch}>
                <X size={13} />
              </button>
            </div>
          ) : (
            activeFilters > 0 && (
              <div className="ws-filter-summary">
                <span className="truncate">
                  {filters.query.trim() ||
                    (compact && filters.onlyOpen
                      ? msg("Only projects with sessions")
                      : msg("Active filters") + " · " + activeFilters)}
                </span>
                <button
                  type="button"
                  aria-label={msg("Clear filters")}
                  onClick={() => setFilters({ ...filters, ...defaultFilters, onlyOpen: false })}
                >
                  <X size={13} />
                </button>
              </div>
            )
          )}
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
              <SidebarViewport
                rows={rows}
                activeWorkspaceId={compact ? (linkedThreadId && threads[linkedThreadId]?.workspaceId) || current : undefined}
                dragSourceKeys={dragPreview.dimmedRowKeys}
                focus={focus}
                render={render}
                filtered={!!filters.query.trim()}
                permissionKey={permissionKey}
              />
            </SortableContext>
            <SidebarDragOverlay project={projectDrag ? projectMap[projectDrag.activeProjectId] : undefined} />
          </DndContext>
        </>
      )}
    </div>
  );

  return (
    <aside
      className="ws-sidebar"
      aria-label={msg("Workspace sidebar")}
      data-view={compact ? "sessions" : "workspaces"}
    >
      <div className="workspace-titlebar" data-floating={!sidebarOpen}>
        <ShellTitlebar />
      </div>
      {panels ? (
        <SidebarRail
          unread={unread}
          waiting={waiting}
          workspaceId={sessionWorkspaceId || undefined}
          panel={sidebarBody}
          open={sidebarOpen}
          select={(panel) => {
            setSidebarBody(panel);
            if (!sidebarOpen) useWorkspaceStore.getState().setSidebarOpen(true);
          }}
        >
          {catalogPanel}
        </SidebarRail>
      ) : sidebarOpen && (
        <SidebarNav
          unread={unread}
          waiting={waiting}
          workspaceId={sessionWorkspaceId || undefined}
        >
          {catalogPanel}
        </SidebarNav>
      )}
      {catalog[details] && (
        <EditWorkspaceDetails key={details} workspace={catalog[details]} close={() => setDetails("")} />
      )}
    </aside>
  );
});
