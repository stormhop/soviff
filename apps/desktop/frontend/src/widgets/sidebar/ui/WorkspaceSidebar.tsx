import { ProjectlessEmpty, ProjectlessSearch, ProjectlessSidebarRow, useProjectlessSidebarData } from "./ProjectlessHistory";
import { openDefaultChat } from "../../tab-group/default-chat";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { useShallow } from "zustand/react/shallow";
import { WorkspaceKind } from "./WorkspaceKind";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { SidebarProject } from "./SidebarProject";
import { FoundWorktrees } from "./FoundWorktrees";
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
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, arrayMove, verticalListSortingStrategy } from "@dnd-kit/sortable";
import {
  Folders,
  ChevronDown,
  ChevronRight,
  House,
  Folder,
  Workflow,
  GitCommitHorizontal,
  Moon,
  Search,
  X,
  Check as CheckIcon,
  X as FailedIcon,
  Clock3,
  GitBranch,
  GitPullRequest,
  Plus,
} from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { chatStatus } from "../../../entities/session/model/chat-status";
import { useThreadList } from "../../../entities/session/model/thread-list";
import { preloadSidebarTabs, useTabsStore } from "../../../entities/workspace-layout/model/tabs-store";
import type { HostedReview, Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { workspaceStatusDefinitions, workspaceStatusLabel } from "../../../entities/workspace/model/workspace-statuses";
import { ShellTitlebar } from "../../app-shell/ui/ShellChrome";
import { relativeTime } from "../../../shared/lib/relative-time";
import { reorderProjects, reviewFoundWorktrees, updateProject, updateWorkspace, wakeWorkspaces } from "../../../shared/api/workspaces";
import { routedThreadId, underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { useActivitySummary } from "../../../shared/api/activity";
import { Hint } from "../../../shared/ui/Hint";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import { SidebarPermissions, useSidebarPermissions } from "./SidebarPermission";
import { Tooltip, TooltipTrigger } from "../../../shared/ui/tooltip";
import { WorkspacePreview } from "./WorkspacePreview";
import { sidebarState, SidebarStatus } from "./SidebarStatus";
import { SidebarNav } from "./SidebarNav";
import { SidebarSearch } from "./SidebarSearch";
import { SpaceSwitcher } from "./SpaceSwitcher";
import { collectSpaceChats } from "../model/space-chats";
import { SidebarGroup } from "./SidebarGroup";
import { SidebarDropIndicator } from "./SidebarDropIndicator";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../../shared/ui/context-menu";
import {
  projectSpaceId,
  showSpace,
  useActiveSpace,
  useSpaces,
  visitWorkspace,
} from "../../../entities/space/model/spaces";
import { openSpaceDialog } from "../../../features/spaces/space-dialogs";
import { AddProjectMenu } from "./AddProjectMenu";
import { ProjectGroupDialog } from "./ProjectGroupDialog";
import { WorkspaceFilters, slotsDefault } from "./WorkspaceFilters";
import {
  buildSidebarRows,
  collapsedByDefault,
  compareWorkspaces,
  defaultFilters,
  foundWorktreesKey,
  listedWithoutChats,
  projectGroupKey,
  workspaceGroup,
  selectRange,
  type Collapse,
  type Filters,
  type Row,
} from "../model/sidebar-rows";
import { displayName, workspaceLabel } from "../../../entities/workspace/model/workspace-name";
import { EditWorkspaceDetails } from "./EditWorkspaceDetails";
import { WorkspaceMenu, openWorkspace, reportError } from "./WorkspaceMenu";
import { droppedSpace, SpaceDropTargets } from "./SpaceDropTargets";
import { SidebarViewport, type ViewRow } from "./SidebarViewport";
import { taskOf } from "../../../entities/work-task/model/work-tasks";
import { summarizeLists } from "../model/sidebar-lists";
import { SidebarWaiting } from "./SidebarLists";
import { useSidebarOpening } from "./sidebar-motion";
import { SidebarTaskRowView, useSidebarTaskRows } from "../../work-task/SidebarTasks";
import { buildUnifiedSidebarRows } from "../model/unified-sidebar-list";
import { ProjectlessCreate } from "./ProjectlessCreate";
import { startHomeTask } from "../../../features/work-task/home-mode";
import { showAdmission } from "../../../pages/onboarding/admission";
import {
  collectProjectBlocks,
  computeProjectDragPreview,
  projectDropBoundary,
  reorderProjectIds,
  gatherGroups,
  groupRowKeys,
  moveProjectGroup,
  type ProjectDragPreview,
  groupHeaderDrop,
  projectGroupDrop,
  type ProjectDrop,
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
const SortRow = memo(function SortRow({
  id,
  children,
  disabled = false,
  projectDragging = false,
  isProjectRow = false,
  indicator = null,
  outside,
}: {
  id: string;
  children: ReactNode;
  disabled?: boolean;
  projectDragging?: boolean;
  isProjectRow?: boolean;
  indicator?: "top" | "bottom" | null;
  outside?: boolean;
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
      {indicator ? <SidebarDropIndicator edge={indicator} outside={outside} /> : null}
      {children}
    </div>
  );
});

type GroupDrag = { key: string; name: string; drop: { row: string; edge: "top" | "bottom"; targets: string[] } | null };

const noProjects: ReadonlySet<string> = new Set();
const sidebarCollision: CollisionDetection = (args) => {
  const spaces = args.droppableContainers.filter(({ id }) => droppedSpace(String(id)));
  const inside = pointerWithin({ ...args, droppableContainers: spaces });
  return inside.length ? inside : closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((item) => !spaces.includes(item)) });
};

function SidebarDragOverlay({ project, group }: { project?: Project; group?: string }) {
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
      style={{ pointerEvents: "none" }}
      zIndex={999}
    >
      {project || group ? (
        <div aria-hidden="true" inert>
          <div className="ws-project-overlay">
            {project ? <ProjectBadge project={project} sidebar className="ws-project-badge" /> : <Folders className="ws-group-icon" size={15} />}
            <span className="truncate">{project?.displayName ?? group}</span>
          </div>
        </div>
      ) : activeNode && <div ref={preview} className="ws-overlay" aria-hidden="true" inert />}
    </DragOverlay>
  );
}
const selectWorkerIds = (workers: { threadId: string }[]) => workers.map(worker => worker.threadId);
const underBranch = (workspace: Workspace) => !workspace.isMain || !!workspace.review;

export const WorkspaceSidebar = memo(function WorkspaceSidebar({ homeWorkspaceId }: { homeWorkspaceId?: string }) {
  const language = useLanguage();
  const workers = useWorkerIndex(selectWorkerIds);
  const { data: agents } = useProvidersQuery();
  const cacheTtl = useSettingsStore((s) => (s.settings.promptCacheTimerEnabled ? s.settings.promptCacheTtlMs : 0));
  const defaultProvider = useSettingsStore((s) => s.settings.provider);
  const { data: summary } = useActivitySummary();
  const workerIds = useMemo(() => new Set(workers.data), [workers.data]);
  const catalogLoaded = useProjectsStore((s) => s.loaded);
  const projectMap = useProjectsStore((s) => s.byId);
  const catalog = useWorkspacesStore((s) => s.byId);
  const { threads, now } = useThreadList();
  const workspaceStates = useMemo(() => {
    const unread = Object.values(threads).filter((t) => !t.archived && t.unread);
    const unreadWorkspaces = new Set(unread.map((t) => t.workspaceId));
    const failedWorkspaces = new Set(unread.filter((t) => sidebarState(chatStatus(t)) === "failed").map((t) => t.workspaceId));
    const workspaceStates = new Map<string, string>();
    for (const w of Object.values(catalog)) {
      if (w.isArchived || w.isSleeping) continue;
      let state = sidebarState(w.status, w.isUnread || unreadWorkspaces.has(w.id));
      if (state === "working" && failedWorkspaces.has(w.id)) state = "failed";
      workspaceStates.set(w.id, state);
    }
    return workspaceStates;
  }, [catalog, threads]);
  const route = useRouterStore((s) => s.route);
  const currentThread = useThreadsStore((s) => routedThreadId(route) || s.activeThreadId);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const catalogRef = useSidebarOpening(sidebarOpen);
  const linkedThreadId = routedThreadId(route);
  const current =
    route.screen === "workspaces"
      ? route.workspaceId ||
        (linkedThreadId && threads[linkedThreadId]?.workspaceId) ||
        Object.values(catalog).find((w) => w.isMain && w.path === activeRepo)?.id ||
        ""
      : "";
  const { permissions, permissionKey, visibleRequests, waiting, waitingChats } = useSidebarPermissions(current);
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
  const spaces = useSpaces();
  const activeSpace = useActiveSpace();
  const projects = useMemo(
    () => Object.values(projectMap).filter((project) => !project.task && projectSpaceId(project, spaces) === activeSpace?.id),
    [projectMap, spaces, activeSpace?.id],
  );
  const visited = useRef<string>(undefined);
  const currentKnown = !!currentProject;
  useEffect(() => {
    if (!catalogLoaded || visited.current === current || (current && !currentKnown)) return;
    const follow = visited.current !== undefined;
    visited.current = current;
    if (current) visitWorkspace(current, follow);
  }, [catalogLoaded, current, currentKnown]);
  const statuses = useMemo(
    () => workspaceStatusDefinitions(Object.values(catalog).map((w) => w.workspaceStatus)),
    [catalog],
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
    if (open && savedCollapse.projects) setSavedCollapse(previous => ({ ...previous, projects: false }));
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
  const collapse = useMemo(() => searching ? searchCollapse : savedCollapse, [searching, searchCollapse, savedCollapse]);
  const [selection, setSelection] = useState<string[]>([]);
  const [focus, setFocus] = useState<{ id: string; reveal?: boolean }>({ id: "" });
  const anchor = useRef("");
  const [rename, setRename] = useState("");
  const [details, setDetails] = useState("");
  useEffect(() => {
    if (route.screen === "welcome") {
      setSelection([]);
      anchor.current = "";
    }
  }, [route.screen]);
  useEffect(() => {
    if (!sidebarOpen) setFocus({ id: "" });
  }, [sidebarOpen]);
  const [projectDrag, setProjectDrag] = useState<{
    activeProjectId: string;
    drop: ProjectDrop | null;
  } | null>(null);
  const [groupDrag, setGroupDrag] = useState<GroupDrag | null>(null);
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
  const { waiting: waitingRows, projectStates } = useMemo(
    () => summarizeLists({ threads, workspaces: catalog, projects: projectMap, spaces, spaceId: activeSpace?.id, waiting: waitingChats,
      listed: (thread) => !compact || !!openChats[thread.workspaceId ?? ""]?.has(thread.id),
    }),
    [threads, catalog, projectMap, spaces, activeSpace?.id, waitingChats, compact, openChats],
  );
  const spaceChats = useMemo(
    () => collectSpaceChats({ threads: Object.values(threads), workspaces: catalog, projects: projectMap, spaces, openChats, waiting: waitingChats }),
    [threads, catalog, projectMap, spaces, openChats, waitingChats],
  );
  const rows = useMemo(
    () =>
      !catalogLoaded
        ? []
        : buildSidebarRows(
            projects,
            Object.values(catalog).filter((w) => !taskOf(w, projectMap)),
            Object.values(threads),
            filters,
            collapse,
            openChats,
            statuses,
            compact ? { pinned, permissions, branches: slots.includes("branch") } : undefined,
          ).filter((r) => r.key !== "projects"),
    [
      projects,
      projectMap,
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
  const taskRows = useSidebarTaskRows(threads, sidebarOpen && !collapse.tasks);
  const projectlessData = useProjectlessSidebarData(threads, now);
  const [expandedTasks, setExpandedTasks] = useState(false);
  const [expandedChats, setExpandedChats] = useState(false);
  const selectedProjectless = route.screen === "projectless" ? route.threadId : undefined;
  const currentTask = taskOf(currentWorkspace, projectMap)?.id;
  const listRows = useMemo(
    () => buildUnifiedSidebarRows({
      waiting: waitingRows,
      tasks: taskRows,
      projectRows: rows.filter((row) => row.type !== "empty" && row.key !== "projects"),
      projectless: projectlessData.items,
      projects,
      currentTask,
      currentProjectless: selectedProjectless,
      expandedTasks,
      expandedChats,
      chatSearch: projectlessData.search !== undefined,
      projectsCollapsed: !!collapse.projects,
      tasksCollapsed: !!collapse.tasks,
      chatsCollapsed: !!collapse.chats,
    }),
    [waitingRows, taskRows, rows, projectlessData.items, projects, currentTask, selectedProjectless, expandedTasks, expandedChats, projectlessData.search, collapse.tasks, collapse.chats, collapse.projects],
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
      const index = listRows.findIndex((r) => (r.type === "project-row" ? r.row.key : r.key) === key);
      if (index < 0) return;
      for (let i = index + direction; i >= 0 && i < listRows.length; i += direction) {
        const wrapper = listRows[i];
        const row = wrapper.type === "project-row" ? wrapper.row : wrapper;
        if (row.type === "task" || row.type === "projectless" || row.type === "waiting" || row.type === "more" ||
          row.type === "session" || row.type === "project" || row.type === "workspace" ||
          (row.type === "project-agents" && !row.threads.length)) {
          setFocus({ id: row.key });
          return;
        }
      }
    },
    [listRows],
  );
  const handleListKey = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches(".ws-task-row > button:first-child, .projectless-row > button:first-child, .ws-waiting-main, .ws-list-more")) return;
    const key = target.closest<HTMLElement>("[data-row]")?.dataset.row;
    if (!key) return;
    event.preventDefault();
    step(key, event.key === "ArrowDown" ? 1 : -1);
  }, [step]);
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
  const draggingProject = projectDrag !== null || groupDrag !== null;
  const dragBlocks = useMemo(() => (draggingProject ? collectProjectBlocks(rows) : []), [draggingProject, rows]);
  const dragPreview = useMemo(
    (): ProjectDragPreview =>
      groupDrag ? {
        rowOffsets: new Map(),
        dimmedRowKeys: new Set(groupRowKeys(rows, groupDrag.key)),
        indicator: groupDrag.drop && { rowKey: groupDrag.drop.row, edge: groupDrag.drop.edge },
      } : computeProjectDragPreview({
        rows,
        activeProjectId: projectDrag?.activeProjectId ?? null,
        targetProjectId: projectDrag?.drop?.targetProjectId ?? null,
        placement: projectDrag?.drop?.placement ?? null,
        headerKey: projectDrag?.drop?.headerKey,
        group: projectDrag?.drop?.group,
      }),
    [rows, projectDrag, groupDrag],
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

  const sameSpace = (a: string, b: string) =>
    projectSpaceId(projectMap[a], spaces) === projectSpaceId(projectMap[b], spaces);

  const pinnedProjects = compact ? pinned : noProjects;
  const groupKeyOf = (id: string) => {
    const project = projectMap[id];
    return project?.projectGroupId && !pinnedProjects.has(id) ? projectGroupKey(project) : "";
  };

  function resolveProjectDrop(
    activeId: string,
    overId: string | null,
    activeCenterY: number | null,
    overRect: { top: number; height: number } | null,
  ): ProjectDrop | null {
    if (!overId) return null;
    const header = rows.find((row) => row.key === overId && row.type === "section-header" && row.group);
    if (header) {
      return groupHeaderDrop({
        activeId,
        headerKey: overId,
        members: useProjectsStore.getState().ids.filter((id) => groupKeyOf(id) === overId).map((id) => projectMap[id]),
        above: activeCenterY !== null && !!overRect && activeCenterY < overRect.top + overRect.height / 3,
        pinned: pinnedProjects,
      });
    }
    const target = projectMap[projectMap[overId] ? overId : (catalog[overId]?.projectId ?? "")];
    if (!target) return null;
    let midpoint = overRect ? overRect.top + overRect.height / 2 : null;
    let below = false;
    if (compact) {
      const boundary = projectDropBoundary(
        dragBlocks.filter((block) => sameSpace(block.projectId, target.id)), activeId, target.id, pinned,
      );
      if (boundary) return pinned.has(activeId) ? boundary : { ...boundary, group: { id: "", name: "" } };
    }
    const index = dragBlocks.findIndex((b) => b.projectId === target.id);
    const block = dragBlocks[index];
    if (block) {
      const firstEl = document.querySelector<HTMLElement>('[data-row="' + CSS.escape(block.rowKeys[0]) + '"]');
      const lastEl = document.querySelector<HTMLElement>(
        '[data-row="' + CSS.escape(block.rowKeys[block.rowKeys.length - 1]) + '"]',
      );
      if (firstEl && lastEl) {
        const top = firstEl.getBoundingClientRect().top;
        const bottom = lastEl.getBoundingClientRect().bottom;
        midpoint = (top + bottom) / 2;
        below = activeCenterY !== null && activeCenterY > bottom;
      }
    }
    const next = dragBlocks[index + 1]?.projectId;
    return projectGroupDrop({
      activeId,
      target,
      placement: activeCenterY !== null && midpoint !== null && activeCenterY >= midpoint ? "after" : "before",
      below,
      lastInGroup: !next || groupKeyOf(next) !== groupKeyOf(target.id),
      pinned: pinnedProjects,
    });
  }

  function handleDragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    const header = rows.find((row) => row.key === id && row.type === "section-header" && row.group);
    if (header?.type === "section-header") {
      setGroupDrag({ key: id, name: header.name, drop: null });
      return;
    }
    if (!projectMap[id]) return;
    setProjectDrag({
      activeProjectId: id,
      drop: null,
    });
  }

  function resolveGroupDrop(key: string, overId: string, centerY: number): GroupDrag["drop"] {
    const project = projectMap[overId] ?? projectMap[catalog[overId]?.projectId ?? ""];
    const target = project ? groupKeyOf(project.id) || project.id : overId;
    if (target === key || (project && pinnedProjects.has(project.id))) return null;
    const grouped = rows.some((row) => row.key === target && row.type === "section-header" && row.group);
    if (!grouped && !project) return null;
    const keys = grouped ? groupRowKeys(rows, target) : (dragBlocks.find((block) => block.projectId === target)?.rowKeys ?? [target]);
    const edges = [keys[0], keys[keys.length - 1]].map((row) => document.querySelector('[data-row="' + CSS.escape(row) + '"]')?.getBoundingClientRect());
    const middle = ((edges[0]?.top ?? 0) + (edges[1]?.bottom ?? edges[0]?.bottom ?? 0)) / 2;
    const above = centerY < middle;
    return {
      row: above ? keys[0] : keys[keys.length - 1],
      edge: above ? "top" : "bottom",
      targets: grouped ? useProjectsStore.getState().ids.filter((id) => groupKeyOf(id) === target) : [target],
    };
  }

  function updateProjectDragPosition(event: DragMoveEvent | DragOverEvent) {
    if (groupDrag) {
      const rect = event.active.rect.current.translated;
      const over = event.over && String(event.over.id);
      const next = over && rect && !droppedSpace(over) ? resolveGroupDrop(groupDrag.key, over, rect.top + rect.height / 2) : null;
      if (next?.row !== groupDrag.drop?.row || next?.edge !== groupDrag.drop?.edge) setGroupDrag({ ...groupDrag, drop: next });
      return;
    }
    const currentDrag = projectDragRef.current;
    if (!currentDrag) return;
    const overId = event.over ? String(event.over.id) : null;
    const translated = event.active.rect.current.translated;
    const activeCenterY = translated ? translated.top + translated.height / 2 : null;
    const next = resolveProjectDrop(currentDrag.activeProjectId, overId, activeCenterY, event.over?.rect ?? null);
    const previous = currentDrag.drop;
    if (
      previous?.targetProjectId === next?.targetProjectId &&
      previous?.placement === next?.placement &&
      previous?.group?.id === next?.group?.id &&
      previous?.headerKey === next?.headerKey
    ) return;
    setProjectDrag({ ...currentDrag, drop: next });
  }

  function handleDragCancel() {
    setGroupDrag(null);
    setProjectDrag(null);
  }
  const toggle = useCallback(
    (key: string) => {
      setCollapse((previous) => ({ ...previous, [key]: !(previous[key] ?? collapsedByDefault(key)) }));
    },
    [setCollapse],
  );
  function foldAll(value: boolean) {
    if (value) {
      setExpandedTasks(false);
      setExpandedChats(false);
      projectlessData.setSearch(undefined);
    }
    setCollapse(
      Object.fromEntries(
        [
          "pinned",
          "sleeping",
          ...projects.map((p) => p.id),
          ...Object.keys(catalog).map((id) => "agents:" + id),
          ...projects.flatMap((p) => (p.projectGroupId ? [projectGroupKey(p)] : [])),
          ...Object.keys(catalog).flatMap((id) => ["children:" + id, "chats:" + id]),
          ...Object.values(catalog)
            .map((w) => workspaceGroup(w, filters.group, statuses).key)
            .filter(Boolean),
          "projects",
          "tasks",
          "chats",
        ].map((k) => [k, value]),
      ),
    );
  }
  async function drop({ active, over }: DragEndEvent) {
    const activeProjectDrag = projectDragRef.current;
    const activeGroupDrag = groupDrag;
    setProjectDrag(null);
    setGroupDrag(null);
    if (!over) return;
    const a = String(active.id),
      b = String(over.id);
    const members = activeGroupDrag ? useProjectsStore.getState().ids.filter((id) => groupKeyOf(id) === a) : projectMap[a] ? [a] : [];
    const destination = droppedSpace(b);
    if (destination) {
      if (members.length) openSpaceDialog({ kind: "move", projectIds: members, spaceId: destination });
      return;
    }
    if (activeGroupDrag) {
      if (!activeGroupDrag.drop) return;
      const { ids } = useProjectsStore.getState();
      const { targets, edge } = activeGroupDrag.drop;
      const next = moveProjectGroup(gatherGroups(ids, groupKeyOf), new Set(members), targets, edge === "top" ? "before" : "after");
      if (next.some((id, i) => ids[i] !== id)) await reorderProjects(next);
      return;
    }
    if (projectMap[a]) {
      const target = activeProjectDrag?.drop;
      if (!target) return;
      const { targetProjectId: targetId, placement, group } = target;
      const ids = useProjectsStore.getState().ids;
      const gathered = gatherGroups(ids, groupKeyOf);
      const regroups = !!group && group.id !== (projectMap[a].projectGroupId ?? "");
      if (regroups || !sameSpace(a, targetId))
        await updateProject(a, {
          ...(!sameSpace(a, targetId) && { spaceId: projectSpaceId(projectMap[targetId], spaces) }),
          ...(regroups && { projectGroupId: group.id, projectGroupName: group.name }),
        });
      const next = targetId === a ? gathered : reorderProjectIds(gathered, a, targetId, placement, compact ? pinned : undefined);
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
          w.setupState !== "creating"
        ) {
          void openDefaultChat(w.id, { blocks: (tab) => !compact || tab.contentType === "agent-session" }).catch(reportError);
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
  const [groupForm, setGroupForm] = useState(false);
  const createGroup = projects.length ? () => setGroupForm(true) : undefined;
  const renderProjectRow = useCallback(
    (row: Row) => {
      switch (row.type) {
        case "section-header": {
          const name = ["pinned", "projects", "sleeping"].includes(row.key) ? msg(row.name) : row.name;
          const expanded = !(collapse[row.key] ?? collapsedByDefault(row.key));
          if (row.group)
            return (
              <SidebarGroup
                rowKey={row.key}
                id={row.group.id}
                spaceId={activeSpace?.id ?? ""}
                name={name}
                count={row.count ?? 0}
                expanded={expanded}
                toggle={() => toggle(row.key)}
                dragging={draggingProject}
                into={dragPreview.intoGroup === row.key}
                before={dragPreview.indicator?.rowKey === row.key && dragPreview.indicator.edge === "top"}
                after={dragPreview.indicator?.rowKey === row.key && dragPreview.indicator.edge === "bottom"}
              />
            );
          return (
            <button
              type="button"
              className="ws-section"
              aria-label={row.count === undefined ? name : name + " · " + row.count}
              aria-expanded={expanded}
              onClick={() => toggle(row.key)}
            >
              <span className="truncate">{name}</span>
              {row.count !== undefined && <span className="ws-section-count">{row.count}</span>}
              <ChevronRight className="ws-section-chevron" size={14} />
            </button>
          );
        }
        case "project": {
          const p = row.project;
          const isProjectDragging = draggingProject;
          return (
            <SortRow
              id={p.id}
              isProjectRow
              projectDragging={isProjectDragging}
              indicator={dragPreview.indicator?.rowKey === p.id ? dragPreview.indicator.edge : null}
              outside={dragPreview.indicator?.outside}
            >
              <SidebarProject
                project={p}
                branch={compact && slots.includes("branch") ? row.workspaces?.find(w => w.isMain)?.branch : undefined}
                count={row.count}
                hasRequests={row.workspaces?.some((w) => permissions.has(w.id))}
                status={projectStates.get(p.id)}
                projects={projects}
                collapsed={!!collapse[p.id]}
                toggle={() => toggle(p.id)}
                compact={compact}
                current={currentProject?.id === p.id ? current : undefined}
                agents={agents}
                pinned={compact && pinned.has(p.id)}
                reviewWorktrees={() => {
                  setCollapse(previous => ({ ...previous, [p.id]: false, [foundWorktreesKey(p.id)]: false }));
                  void reviewFoundWorktrees(p.id).catch(reportError);
                }}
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
        case "found-worktrees":
          return (
            <FoundWorktrees
              project={row.project}
              worktrees={row.worktrees}
              expanded={collapse[row.key] === false}
              toggle={() => toggle(row.key)}
              open={openWorkspace}
            />
          );
        case "project-agents": {
          const { workspace: w, threads: sessions } = row;
          const branch = w.kind !== "folder" && slots.includes("branch") && w.branch;
          const working = sessions.some((thread) => sidebarState(thread.status) === "working");
          const name = branch || workspaceLabel(w, row.project.displayName);
          const detached = w.kind === "worktree" && !w.branch;
          return (
            <WorkspaceMenu
              workspace={w}
              selected={selection}
              agents={agents}
              select={() => setSelection([w.id])}
              edit={() => setDetails(w.id)}
            >
              <div className="ws-project-agents" data-workspace-card={w.id} data-nested={underBranch(w) || undefined}>
                {dragPreview.indicator?.rowKey === row.key && <SidebarDropIndicator {...dragPreview.indicator} />}
                {(!sessions.length || underBranch(w)) && <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="ws-branch-heading"
                      aria-current={(!sessions.length && current === w.id) || undefined}
                      onClick={() => openWorkspace(w.id)}
                      onKeyDown={(e) => {
                        if (sessions.length) return;
                        if (e.key === "ArrowDown" || e.key === "ArrowUp") step(row.key, e.key === "ArrowDown" ? 1 : -1);
                        else if (e.key === "ArrowLeft") setFocus({ id: w.projectId });
                        else return;
                        e.preventDefault();
                      }}
                    >
                      {working ? <SidebarStatus state="working" /> : !sessions.length && w.isSleeping ? <Moon size={13} role="img" aria-label={msg("Sleeping")} /> : branch ? <GitBranch size={13} /> : detached ? <GitCommitHorizontal size={13} /> : <Folder size={13} />}
                      <span className="ws-chat-branch">{name}</span>
                      {detached && <WorkspaceKind workspace={w} />}
                      {w.isMain && <House size={12} role="img" aria-label={msg("main folder")} />}
                      {slots.includes("links") && w.review && <SidebarReview review={w.review} compact />}
                    </button>
                  </TooltipTrigger>
                  {!w.isMain && <WorkspacePreview workspace={w} threads={sessions} name={name} />}
                </Tooltip>}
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
              <div className="ws-session" data-nested={underBranch(w) || undefined}>
                {indicator?.rowKey === row.key && <SidebarDropIndicator {...indicator} />}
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
          const isProjectDragging = draggingProject;
          const showBranchAsName =
            slots.includes("branch") &&
            w.branch &&
            w.isMain &&
            w.displayName === projectMap[w.projectId]?.displayName;
          const name = showBranchAsName ? displayName(w.branch!) : workspaceLabel(w, projectMap[w.projectId]?.displayName);
          const assignedStatus = slots.includes("status") && w.workspaceStatus && statuses.find((item) => item.id === w.workspaceStatus);
          const statusLabel = assignedStatus ? workspaceStatusLabel(assignedStatus) : w.workspaceStatus;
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
                            const direction = e.key === "ArrowDown" ? 1 : -1;
                            const next = order[order.indexOf(w.id) + direction];
                            if (next) {
                              setFocus({ id: next });
                              setSelection([next]);
                            } else step(w.id, direction);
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
      activeSpace,
      agents,
      defaultProvider,
      cacheTtl,
      collapse,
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
      draggingProject,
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
  const activeFilters =
    filters.hidden.length +
    filters.hiddenProjects.length +
    Number(!!filters.query.trim()) +
    Number(!!(compact && filters.onlyOpen));
  const expanded = (!collapse.projects && rows.some(row =>
    (row.type === "project" && row.count > 0 && !collapse[row.key]) ||
    (row.type === "project-agents" && !collapse[row.key]) ||
    (row.type === "section-header" && !(collapse[row.key] ?? row.key === "sleeping")) ||
    (row.type === "workspace" && ((row.childCount && !collapse["children:" + row.key]) ||
      (row.threads.length > 1 && !collapse["chats:" + row.key]))),
  )) || (!collapse.tasks && taskRows.length > 0) || (!collapse.chats && projectlessData.items.length > 0);
  const renderUnifiedRow = useCallback((row: ViewRow) => {
    if (row.type === "project-row") return renderProjectRow(row.row);
    if (row.type === "waiting") return <SidebarWaiting chats={row.chats} />;
    if (row.type === "task-heading") {
      const fold = !!collapse.tasks;
      const repositories = projects.some((project) => project.kind === "git");
      return (
        <header className="ws-list-heading" data-section="tasks">
          <button type="button" className="ws-list-heading-title" aria-expanded={!fold} onClick={() => toggle("tasks")}>
            <span>{msg("Tasks")}</span><ChevronRight size={14} />
          </button>
          <Hint label={msg("New task in several repositories")}>
            <button type="button" aria-label={msg("New task in several repositories")} onClick={() => (repositories ? startHomeTask() : showAdmission())}><Plus size={15} /></button>
          </Hint>
        </header>
      );
    }
    if (row.type === "task")
      return <SidebarTaskRowView row={row.row} current={row.row.task.id === currentTask} />;
    if (row.type === "projects-heading") {
      const projectExpanded = expanded;
      return (
        <header className="ws-list-heading ws-projects-heading" data-section="projects">
          <button type="button" className="ws-list-heading-title" aria-expanded={!collapse.projects} onClick={() => toggle("projects")} aria-label={msg("{{count}} projects", { count: row.count })}>
            <span>{msg("Projects")}</span><ChevronRight size={14} />
          </button>
          <WorkspaceFilters
            compact={compact}
            filters={filters}
            setFilters={setFilters}
            slots={slots}
            setSlots={setSlots}
            projects={projects}
            filtered={activeFilters > 0}
            search={openSearch}
            reveal={showCurrentSession}
            expanded={projectExpanded}
            foldAll={foldAll}
          />
          <AddProjectMenu createGroup={createGroup} />
        </header>
      );
    }
    if (row.type === "chats-heading") {
      const folded = !!collapse.chats;
      return (
        <>
        <header className="ws-list-heading" data-section="chats">
          <button type="button" className="ws-list-heading-title" aria-expanded={!folded} onClick={() => toggle("chats")}>
            <span>{msg("Chats")}</span><ChevronRight size={14} />
          </button>
          <Hint label={msg("Search chats")}>
            <button type="button" aria-label={msg("Search chats")} aria-pressed={projectlessData.search !== undefined} onClick={() => {
              if (folded) toggle("chats");
              projectlessData.setSearch(projectlessData.search === undefined ? "" : undefined);
            }}><Search size={14} /></button>
          </Hint>
          <ProjectlessCreate side="right" onStart={() => projectlessData.setSearch(undefined)}>
            <button type="button" aria-label={msg("New chat without a project")}><Plus size={15} /></button>
          </ProjectlessCreate>
        </header>
        {!folded && projectlessData.search !== undefined && <ProjectlessSearch data={projectlessData} />}
        </>
      );
    }
    if (row.type === "projectless")
      return <ProjectlessSidebarRow item={row.item} selected={selectedProjectless === row.item.chat.id} now={now} term={projectlessData.term} />;
    if (row.type === "more")
      return (
        <button
          type="button"
          className="ws-list-more"
          aria-expanded={row.expanded}
          onClick={() => {
            const expand = row.section === "tasks" ? setExpandedTasks : setExpandedChats;
            expand(!row.expanded);
            if (row.expanded) setFocus({ id: row.key });
          }}
        >
          {row.expanded ? msg("Show less") : msg("More {{count}}", { count: row.count })}
        </button>
      );
    if (row.type === "empty-section") {
      if (row.section === "chats") return <ProjectlessEmpty data={projectlessData} />;
      return <p className="ws-list-empty">{msg(row.section === "projects" ? (activeFilters ? "No results" : "No projects in this space yet") : "No tasks in this space yet")}</p>;
    }
    return renderProjectRow(row);
  }, [
    renderProjectRow, collapse, projects, expanded, compact, filters, setFilters, slots, setSlots,
    activeFilters, openSearch, showCurrentSession, foldAll, createGroup, projectlessData,
    selectedProjectless, now, currentTask, toggle,
  ]);
  function reveal() {
    if (route.screen === "projectless" && route.threadId) {
      if (!sidebarOpen) useWorkspaceStore.getState().setSidebarOpen(true);
      setExpandedChats(true);
      setSavedCollapse((previous) => ({ ...previous, chats: false }));
      projectlessData.setSearch(undefined);
      setFocus({ id: "projectless:" + route.threadId, reveal: true });
      return;
    }
    const thread = linkedThreadId || currentThread;
    const owner = (thread && threads[thread]?.workspaceId) || current;
    const workspace = compact && current ? catalog[owner] : currentWorkspace;
    if (!workspace || workspace.isArchived || projectMap[workspace.projectId]?.hiddenAt) return;
    const space = projectSpaceId(projectMap[workspace.projectId], spaces);
    if (activeSpace?.id !== space) showSpace(space);
    if (!sidebarOpen) useWorkspaceStore.getState().setSidebarOpen(true);
    const task = taskOf(workspace, projectMap);
    if (task) {
      setExpandedTasks(true);
      setSavedCollapse((previous) => ({ ...previous, tasks: false }));
      setFocus({ id: "task:" + task.id, reveal: true });
      return;
    }
    setFiltering(false);
    const listKey = compact ? "agents:" + owner : "chats:" + current;
    if (collapse.projects || !order.includes(workspace.id) || collapse[listKey] || (compact && (filters.query || filters.onlyOpen))) {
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
        if (project?.projectGroupId) expanded[projectGroupKey(project)] = false;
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
    const key = thread && openChats[owner]?.has(thread) ? "chat:" + thread
      : !openChats[owner]?.size && listedWithoutChats(workspace) ? "agents:" + owner : workspace.projectId;
    setFocus({ id: compact ? key : current, reveal: true });
  }
  function showCurrentSession() {
    if (route.screen === "workspaces" || route.screen === "projectless") reveal();
    else useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: sessionWorkspaceId });
  }

  const catalogPanel = (
    <DndContext
      sensors={sensors}
      collisionDetection={sidebarCollision}
      onDragStart={handleDragStart}
      onDragOver={updateProjectDragPosition}
      onDragMove={updateProjectDragPosition}
      onDragCancel={handleDragCancel}
      onDragEnd={(e) => void drop(e).catch(reportError)}
    >
      <div ref={catalogRef} className="ws-catalog">
        {groupForm && <ProjectGroupDialog spaceId={activeSpace?.id ?? ""} close={() => setGroupForm(false)} />}
        {draggingProject && spaces.length > 1 && <SpaceDropTargets spaces={spaces.filter((space) => space.id !== activeSpace?.id)} />}
        {searchVisible && (
          <div className="ws-filter-summary ws-list-search">
            <Search size={13} />
            <input
              ref={searchField}
              autoFocus={filtering}
              aria-label={msg("Filter workspaces")}
              placeholder={msg("Filter workspaces")}
              value={filters.query}
              onChange={(event) => {
                setSearchCollapse({});
                setFilters((previous) => ({ ...previous, query: event.target.value }));
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  clearSearch();
                } else if (event.key === "ArrowDown" || event.key === "Enter") {
                  event.preventDefault();
                  const first = rows.find((row) => row.type === "session") ?? rows.find((row) => row.type === "project");
                  if (first) setFocus({ id: first.key });
                }
              }}
            />
            <button type="button" aria-label={msg("Clear filters")} onClick={clearSearch}><X size={13} /></button>
          </div>
        )}
        {activeFilters > 0 && !searchVisible && (
          <div className="ws-filter-summary">
            <span className="truncate">
              {filters.query.trim() || (compact && filters.onlyOpen ? msg("Only projects with sessions") : msg("Active filters") + " · " + activeFilters)}
            </span>
            <button type="button" aria-label={msg("Clear filters")} onClick={() => setFilters((previous) => ({ ...previous, ...defaultFilters, onlyOpen: false }))}><X size={13} /></button>
          </div>
        )}
        {!catalogLoaded ? (
          <SkeletonRows rows={7} icon className="px-4" rowClassName="h-9 py-0" />
        ) : (
          <SortableContext items={sortable} strategy={verticalListSortingStrategy}>
            <div className="ws-scroll-frame" onKeyDown={handleListKey}>
              <SidebarViewport
                rows={listRows}
                selectedKey={selectedProjectless ? "projectless:" + selectedProjectless : currentTask ? "task:" + currentTask : undefined}
                dragSourceKeys={dragPreview.dimmedRowKeys}
                focus={focus}
                render={renderUnifiedRow}
                filtered={!!filters.query.trim() || !!projectlessData.term}
                permissionKey={permissionKey}
              />
            </div>
          </SortableContext>
        )}
        <SidebarDragOverlay project={projectDrag ? projectMap[projectDrag.activeProjectId] : undefined} group={groupDrag?.name} />
        <SidebarNav summary={summary} waiting={waiting} />
      </div>
    </DndContext>
  );

  return (
    <aside
      className="ws-sidebar"
      aria-label={msg("Workspace sidebar")}
      data-view={compact ? "sessions" : "workspaces"}
      onContextMenu={(event) => {
        if (!(event.target as Element).closest("input, textarea, [contenteditable=true]")) event.preventDefault();
      }}
    >
      <div className="workspace-titlebar" data-floating={!sidebarOpen}>
        <ShellTitlebar waiting={waiting}>
          <SpaceSwitcher chats={spaceChats} />
          <SidebarSearch />
        </ShellTitlebar>
      </div>
      {sidebarOpen && catalogPanel}
      {catalog[details] && (
        <EditWorkspaceDetails key={details} workspace={catalog[details]} close={() => setDetails("")} />
      )}
    </aside>
  );
});
