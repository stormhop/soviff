import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Folder, History } from "lucide-react";
import { toast } from "sonner";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { agentKind } from "../../entities/provider/model/types";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { spaceName, useActiveSpace } from "../../entities/space/model/spaces";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type { ThreadSnapshot } from "../../entities/session/model/types";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import {
  apply,
  currentLayout,
  loadLayout,
  makeTab,
  takeClosedTab,
  useTabsStore,
} from "../../entities/workspace-layout/model/tabs-store";
import { RailPageSearchInput } from "../../pages/rail-page/RailPage";
import { api } from "../../shared/api/client";
import { useProvidersQuery } from "../../shared/api/query-client";
import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { copyText } from "../../shared/lib/clipboard";
import { relativeTime } from "../../shared/lib/relative-time";
import { routedThreadId, useRouterStore } from "../../shared/router/hash-router";
import { Button } from "../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { Hint } from "../../shared/ui/Hint";
import { SkeletonRows } from "../../shared/ui/skeleton";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { openSidebarTab } from "../right-sidebar/tabs";
import { WorkspaceKind } from "../sidebar/ui/WorkspaceKind";
import { openWorkspace } from "../sidebar/ui/WorkspaceMenu";
import { ensureOwner, linkSession } from "./open-session";
import { taskOf } from "../../entities/work-task/model/work-tasks";
import { followHistoryProject, setHistoryQuery, setHistoryScope, useHistoryPanel } from "./history-panel";
import {
  DeleteSessionDialog,
  ImportSessionDialog,
  type DeleteTarget,
} from "./SessionDialogs";
import { needsRestore, SessionHistoryRow, type WorktreeStatus } from "./SessionHistoryRow";
import {
  groupSessions,
  mergeSessions,
  splitHistoryRows,
  type AgentSession,
  type ChatHit,
  type Group,
  type Row,
} from "./session-library";
import type { ScanStatus } from "./SessionScanStrip";
import { SessionOptions, useSessionView } from "./SessionViewOptions";
import "./session-history.css";

type HistoryDisplayRow = Row | Group;
const displayRowKey = (row: { key: string }) => row.key;
const estimateRowHeight = (row: HistoryDisplayRow) => row.kind === "group" ? (row.section ? 38 : 28) : 45;
const validResumeId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(id);

export function resumeCommand(s: Pick<AgentSession, "agent" | "id">) {
  if (s.agent === "codex") return "codex resume " + s.id;
  if (s.agent === "antigravity") return "agy --resume " + s.id;
  return "claude --resume " + s.id;
}

const lastVisit = { top: 0, collapsed: new Set<string>() };

export function SessionHistory({ ws }: { ws: string }) {
  const language = useLanguage();
  const client = useQueryClient();
  const input = useHistoryPanel((state) => state.query);
  const requestedScope = useHistoryPanel((state) => state.scope);
  const [query, setQuery] = useState(input.trim());
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [cursor, setCursor] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<DeleteTarget | null>(null);
  const [confirmImport, setConfirmImport] = useState<AgentSession | null>(null);
  const [importError, setImportError] = useState("");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(lastVisit.collapsed);
  const search = useRef<HTMLInputElement>(null);
  const [view, updateView] = useSessionView();
  const providers = useProvidersQuery();
  const defaultProvider = useSettingsStore((state) => state.settings.provider);
  const workspaces = useWorkspacesStore((state) => state.byId);
  const projects = useProjectsStore((state) => state.byId);
  const activeChat = useRouterStore((state) => routedThreadId(state.route));
  const tabsByWorktree = useTabsStore((state) => state.tabsByWorktree);
  const currentWorkspace = workspaces[ws];
  const currentProject = currentWorkspace?.projectId;
  const filteredProject = requestedScope.startsWith("project:") ? requestedScope.slice(8) : "";
  const space = useActiveSpace();
  const task = taskOf(currentWorkspace, projects);
  const area = (filteredProject && !projects[filteredProject]) || (requestedScope === "task" && !task) ? "project" : requestedScope === "space" && !space ? "all" : requestedScope;
  const scope = area === "space" || area.startsWith("project:") ? "all" : area;
  const scopeId = scope === "all" ? "" : ws;
  useEffect(() => {
    if (currentProject) followHistoryProject(currentProject);
  }, [currentProject]);
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [input]);
  const chats = useQuery({
    queryKey: ["sessions", scopeId, scope, query],
    queryFn: ({ signal }) =>
      api<ChatHit[]>("sessions/search", { workspaceId: ws, action: scope, query }, signal),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === scopeId && previousQuery?.queryKey[2] === scope ? previous : undefined,
    staleTime: 0,
    refetchInterval: 15_000,
    gcTime: query ? 30_000 : 300_000,
  });
  const agents = useQuery({
    queryKey: ["agent-sessions", scopeId, scope, query],
    queryFn: ({ signal }) =>
      api<AgentSession[]>("sessions/agents", { workspaceId: ws, action: scope, query }, signal),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === scopeId && previousQuery?.queryKey[2] === scope ? previous : undefined,
    staleTime: 0,
    refetchInterval: 15_000,
    gcTime: query ? 30_000 : 300_000,
  });
  useEffect(() => {
    const refetch = () => {
      void client.invalidateQueries({ queryKey: ["sessions"] });
      void client.invalidateQueries({ queryKey: ["agent-sessions"] });
    };
    window.addEventListener("focus", refetch);
    return () => window.removeEventListener("focus", refetch);
  }, [client]);
  const scan = useQuery({
    queryKey: ["agent-sessions-scan", agents.dataUpdatedAt],
    enabled: optionsOpen && view.disk,
    gcTime: 0,
    queryFn: ({ signal }) => api<ScanStatus>("sessions/scan", { workspaceId: ws }, signal),
    placeholderData: (previous) => previous,
  });
  const rows = useMemo(
    () => mergeSessions(chats.data ?? [], agents.data ?? [], providers.data ?? [], defaultProvider, workspaces, query),
    [language, chats.data, agents.data, providers.data, defaultProvider, workspaces, query],
  );
  const agentChoices = useMemo(() => {
    const labels = new Map<string, string>([
      ["codex", "Codex"],
      ["claude", "Claude"],
      ["antigravity", "Antigravity"],
    ]);
    for (const p of providers.data ?? []) {
      const kind = agentKind(p);
      if (!labels.has(kind)) labels.set(kind, p.name);
    }
    for (const row of rows)
      if (!labels.has(row.agent)) labels.set(row.agent, row.agent || "Agent");
    return [...labels].map(([id, label]) => ({ id, label }));
  }, [rows, providers.data]);
  const openPaneByChatId = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      if (row.kind === "chat" && row.open && !tabsByWorktree[row.workspaceId])
        map.set(row.id, row.workspaceId);
    }
    for (const [workspaceId, tabs] of Object.entries(tabsByWorktree)) {
      for (const tab of tabs) {
        if (tab.contentType === "agent-session" && !map.has(tab.entityId))
          map.set(tab.entityId, workspaceId);
      }
    }
    return map;
  }, [tabsByWorktree, rows]);
  const filtered = useMemo(() => {
    const project = area.startsWith("project:") ? area.slice(8) : "";
    const list = rows.filter(
      (row) =>
        (view.disk || row.kind === "chat") &&
        (!project || row.projectId === project) &&
        (area !== "space" || projects[row.projectId]?.spaceId === space?.id) &&
        (!view.agents || view.agents.includes(row.agent)) &&
        (!view.hideEmpty || row.hasMessages),
    );
    const key = !query && view.sort === "created" ? "created" : "updated";
    return list.sort(
      (a, b) =>
        (query && view.searchSort === "relevance" ? b.relevance - a.relevance : 0) ||
        b[key] - a[key] ||
        a.key.localeCompare(b.key),
    );
  }, [rows, view, query, area, projects, space?.id]);
  const display = useMemo<HistoryDisplayRow[]>(() => {
    const partitions = splitHistoryRows(filtered, openPaneByChatId);
    const groups = [
      { id: "open" as const, label: msg("Open conversations"), items: partitions.open },
      { id: "closed" as const, label: msg("Closed conversations"), items: partitions.closed },
    ];
    const result: HistoryDisplayRow[] = [];
    for (const section of groups) {
      if (!section.items.length) continue;
      const key = "session-state:" + section.id;
      result.push({
        kind: "group",
        key,
        label: section.label,
        count: section.items.length,
        first: section.items[0],
        section: section.id,
      });
      if (!collapsed.has(key))
        result.push(...groupSessions(
          section.items,
          view,
          projects,
          workspaces,
          agentChoices,
          collapsed,
          query,
          undefined,
          key + ":",
        ));
    }
    return result;
  }, [language, filtered, projects, view, agentChoices, collapsed, query, workspaces, openPaneByChatId]);

  async function openChat(
    id: string,
    title: string,
    workspaceId: string,
    archived = false,
  ) {
    setBusy(true);
    try {
      const owner =
        !workspaceId && archived
          ? (await api<Workspace>("sessions/original-workspace", { id })).id
          : workspaceId;
      await ensureOwner(owner);
      if (archived) {
        const restored = await api<{ workspaceId: string }>("thread/restore", {
          id,
        });
        if (restored.workspaceId !== owner)
          throw new Error(msg("The original workspace is unavailable."));
      }
      await openSidebarTab(owner, "agent-session", id, title);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  function openSession(row: Row) {
    if (busy) return;
    setCursor(row.key);
    if (row.kind === "chat")
      void openChat(row.id, row.title, row.workspaceId, row.archived);
    else if (row.session.chatId && row.session.workspaceId)
      void openChat(row.session.chatId, row.title, row.session.workspaceId);
    else if (row.hasMessages) void importSession(row.session);
  }
  async function importSession(s: AgentSession, importIntoCurrent = false) {
    if (!s.workspaceId) {
      return openOriginalProject(s);
    }
    const targetWorkspaceId = s.workspaceId;
    setBusy(true);
    try {
      await ensureOwner(targetWorkspaceId);
      const snap = await api<ThreadSnapshot>("sessions/import", {
        workspaceId: targetWorkspaceId,
        importIntoCurrent,
        path: s.path,
      });
      linkSession(s, snap);
      setCursor("chat:" + snap.thread.id);
      if (snap.thread.workspaceId === targetWorkspaceId)
        await openSidebarTab(
          targetWorkspaceId,
          "agent-session",
          snap.thread.id,
          snap.thread.title,
        );
      else
        await openChat(
          snap.thread.id,
          snap.thread.title,
          snap.thread.workspaceId || "",
        );
      void client.invalidateQueries({ queryKey: ["sessions"] });
      void client.invalidateQueries({ queryKey: ["agent-sessions"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function openOriginalProject(s: AgentSession) {
    setBusy(true);
    setImportError("");
    try {
      const owner = await api<Workspace>("sessions/original-workspace", {
        workspaceId: ws,
        path: s.path,
      });
      setConfirmImport(null);
      await importSession({ ...s, workspaceId: owner.id });
    } catch (e) {
      setConfirmImport(s);
      setImportError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function resume(id: string, workspaceId: string, provider?: string) {
    setBusy(true);
    try {
      await ensureOwner(workspaceId);
      const snap = provider
        ? await api<ThreadSnapshot>("thread/handoff", { id, provider })
        : await (async () => {
            const original = await api<ThreadSnapshot>("thread/get", { id });
            const turns = original.turns.filter((t) => t.status !== "reverted");
            const last = turns.at(-1);
            if (!last) throw new Error(msg("This chat has no completed turns"));
            return api<ThreadSnapshot>("thread/fork", {
              id,
              turnId: last.id,
              latestTurnId: original.turns.at(-1)?.id,
            });
          })();
      useThreadsStore.getState().hydrateSnapshot(snap);
      await openChat(
        snap.thread.id,
        snap.thread.title,
        snap.thread.workspaceId || "",
      );
      void client.invalidateQueries({ queryKey: ["sessions"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function handoffAgentSession(s: AgentSession, provider: string) {
    setBusy(true);
    try {
      const target =
        s.workspaceId ||
        (
          await api<Workspace>("sessions/original-workspace", {
            workspaceId: ws,
            path: s.path,
          })
        ).id;
      await ensureOwner(target);
      const imported = await api<ThreadSnapshot>("sessions/import", {
        workspaceId: target,
        path: s.path,
      });
      linkSession(s, imported);
      setCursor("chat:" + imported.thread.id);
      const snap = await api<ThreadSnapshot>("thread/handoff", {
        id: imported.thread.id,
        provider,
      });
      useThreadsStore.getState().hydrateSnapshot(snap);
      await openChat(
        snap.thread.id,
        snap.thread.title,
        snap.thread.workspaceId || target,
      );
      void client.invalidateQueries({ queryKey: ["sessions"] });
      void client.invalidateQueries({ queryKey: ["agent-sessions"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function resumeInTerminal(s: AgentSession) {
    setBusy(true);
    try {
      const target =
        s.workspaceId ||
        (
          await api<Workspace>("sessions/original-workspace", {
            workspaceId: ws,
            path: s.path,
          })
        ).id;
      await ensureOwner(target);
      await loadLayout(target);
      const layout = currentLayout(target);
      if (!layout) throw new Error(msg("The workspace layout is unavailable."));
      const id = crypto.randomUUID();
      const title =
        s.agent === "codex"
          ? msg("Codex")
          : s.agent === "antigravity"
            ? msg("Antigravity")
            : msg("Claude");
      await api("pty/open", {
        workspaceId: target,
        id,
        title,
        command: resumeCommand(s),
      });
      const tab = makeTab(target, layout.activeGroupId, "terminal", id, title);
      apply(target, { type: "open", tab });
      useRouterStore
        .getState()
        .navigate({ screen: "workspaces", workspaceId: target, tabId: tab.id });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const providersByExcludedAgent = useMemo(() => {
    const list = providers.data ?? [];
    const byAgent = new Map<string, typeof list>();
    for (const choice of agentChoices) {
      byAgent.set(
        choice.id,
        list.filter((p) => agentKind(p) !== choice.id),
      );
    }
    return byAgent;
  }, [providers.data, agentChoices]);
  async function remove(target: DeleteTarget) {
    setBusy(true);
    setDeleteError("");
    try {
      if (target.kind === "chat") {
        const { id, workspaceId } = target.chat;
        if (workspaceId) await loadLayout(workspaceId);
        await api("thread/delete", { id });
        const ids =
          currentLayout(workspaceId)
            ?.tabs.filter(
              (tab) =>
                tab.contentType === "agent-session" && tab.entityId === id,
            )
            .map((tab) => tab.id) ?? [];
        if (ids.length)
          apply(workspaceId, { type: "close", ids, forget: true });
        while (takeClosedTab(workspaceId, "agent-session", id)) {}
        client.setQueriesData<AgentSession[]>(
          { queryKey: ["agent-sessions"] },
          (sessions) =>
            sessions?.map((item) =>
              item.chatId === id ? { ...item, chatId: undefined } : item,
            ),
        );
        toast.success(msg("Chat deleted"));
      } else {
        const { id, path } = target.session;
        await api("sessions/delete", { workspaceId: ws, path, id });
        client.setQueriesData<AgentSession[]>(
          { queryKey: ["agent-sessions"] },
          (sessions) => sessions?.filter((item) => item.path !== path),
        );
        toast.success(msg("Session moved to Trash"));
      }
      setConfirmDelete(null);
      await Promise.all(
        ["sessions", "agent-sessions"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } catch (e) {
      setDeleteError(e instanceof Error ? msg(e.message) : String(e));
    } finally {
      setBusy(false);
    }
  }
  const copy = useCallback(
    (text: string, label: string) =>
      void copyText(text).then(
        () => toast.success(msg("{{label}} copied", { label })),
        () => toast.error(msg("Clipboard is unavailable")),
      ),
    [],
  );
  const loading = chats.isLoading || (view.disk && agents.isLoading);
  const waiting = loading && !display.length;
  const error = chats.error ?? (view.disk ? agents.error : null);
  const { refresh, refreshing } = useRefresh(
    () => Promise.all([chats.refetch(), agents.refetch()]),
    chats.isFetching || agents.isFetching,
  );
  const selected = cursor || (activeChat ? "chat:" + activeChat : "");
  useEffect(() => setCursor(""), [activeChat, query, area]);
  const filterKey = JSON.stringify([area, query, view]);
  const previousFilter = useRef(filterKey);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!scroll) return;
    if (previousFilter.current !== filterKey) {
      scroll.scrollTop = 0;
      previousFilter.current = filterKey;
      restored.current = true;
    } else if (!loading && !restored.current) {
      restored.current = true;
      scroll.scrollTop = lastVisit.top;
    }
  }, [scroll, filterKey, loading]);
  useLayoutEffect(() => {
    lastVisit.collapsed = collapsed;
  }, [collapsed]);
  function navigateList(key: string, focus = false) {
    if (input.trim() !== query) return;
    const index = display.findIndex((row) => row.key === selected);
    if (key === "Enter") {
      const row = display[index] ?? (query ? display[0] : undefined);
      if (row && row.kind !== "group") openSession(row);
      return;
    }
    const step = key === "ArrowUp" ? -1 : 1;
    let position = index + step;
    while (display[position]?.kind === "group") position += step;
    const next = display[position];
    if (!next) return;
    setCursor(next.key);
    requestAnimationFrame(() => {
      const button = scroll?.querySelector<HTMLButtonElement>(
        '.history-row[data-session-key="' + CSS.escape(next.key) + '"] .history-name',
      );
      button?.scrollIntoView({ block: "nearest" });
      if (focus) button?.focus({ preventScroll: true });
    });
  }
  const scopes = [
    ...(task ? [{ id: "task", label: msg("Task: {{name}}", { name: task.displayName }) }] : []),
    { id: "workspace", label: msg("Current workspace") },
    { id: "project", label: projects[currentProject ?? ""]?.displayName || msg("Current project") },
    ...(space ? [{ id: "space", label: spaceName(space) }] : []),
    { id: "all", label: msg("All projects") },
    ...Object.values(projects)
      .filter((project) => project.id !== currentProject && !project.task)
      .map((project) => ({ id: "project:" + project.id, label: project.displayName })),
  ];
  const scopeLabel = scopes.find((item) => item.id === area)?.label;
  const narrowed = area !== "all" || !!input || !!view.agents || view.hideEmpty;
  function renderSession(row: Row) {
    const owner = row.kind === "chat" ? row.workspaceId : row.session.workspaceId || "";
    const workspace = owner ? workspaces[owner] : undefined;
    const status: WorktreeStatus = !workspace
      ? "missing"
      : owner === ws
        ? "current"
        : workspace.isArchived
          ? "archived"
          : "active";
    const chatId = row.kind === "chat" ? row.id : row.session.chatId;
    const pane = chatId ? openPaneByChatId.get(chatId) : undefined;
    const disk = row.kind === "chat" ? row.disk : row.session;
    const resumable = disk && !disk.foreign && validResumeId(disk.id) ? disk : undefined;
    return (
      <SessionHistoryRow
        key={row.key}
        ws={ws}
        row={row}
        showProject={(area === "all" || area === "space" || area === "task") && view.group !== "project"}
        selected={selected === row.key}
        busy={busy}
        age={relativeTime(row.when)}
        project={projects[row.projectId]}
        workspace={workspace}
        status={status}
        originalPane={!!pane}
        restore={needsRestore(row, workspace)}
        providers={providersByExcludedAgent.get(row.agent) ?? []}
        command={resumable && resumeCommand(resumable)}
        onOpen={() => openSession(row)}
        onResumeInNewChat={row.kind === "chat" ? () => void resume(row.id, row.workspaceId) : undefined}
        onResumeInTerminal={resumable && (() => void resumeInTerminal(resumable))}
        onHandoff={(provider) => {
          if (row.kind === "chat") void resume(row.id, row.workspaceId, provider);
          else void handoffAgentSession(row.session, provider);
        }}
        onJumpToWorktree={
          workspace && !workspace.isArchived && !workspace.isSleeping
            ? () => openWorkspace(workspace.id)
            : undefined
        }
        onDelete={row.kind === "chat" ? () => setConfirmDelete({ kind: "chat", chat: row }) : undefined}
        onTrash={disk && (() => setConfirmDelete({ kind: "disk", session: disk }))}
        copy={copy}
      />
    );
  }
  return (
    <section
      className="session-history"
      aria-label={msg("Chat history")}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.code === "KeyF") {
          event.preventDefault();
          event.stopPropagation();
          search.current?.focus();
          search.current?.select();
        }
      }}
    >
      <div className="history-toolbar">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="ghost-muted" className="history-scope" aria-label={msg("Session scope")}>
              <Folder />
              <span className="truncate">{scopeLabel}</span>
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-80">
            <DropdownMenuRadioGroup value={area} onValueChange={setHistoryScope}>
              {scopes.map((item) => (
                <DropdownMenuRadioItem key={item.id} value={item.id}>
                  <span className="truncate">{item.label}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="grow" />
        <SessionOptions
          open={optionsOpen}
          onOpenChange={setOptionsOpen}
          view={view}
          update={updateView}
          choices={agentChoices}
          searching={!!query}
          scan={scan.data}
          scanning={agents.isFetching}
        />
        <Hint label={msg("Refresh session history")}>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={msg("Refresh session history")}
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshIcon busy={refreshing} />
          </Button>
        </Hint>
      </div>
      <div className="history-search">
        <RailPageSearchInput
          inputRef={search}
          shortcut={false}
          value={input}
          onChange={setHistoryQuery}
          onClear={() => setHistoryQuery("")}
          clearLabel={msg("Clear session search")}
          placeholder={msg("Search chats")}
          ariaLabel={msg("Search chats")}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
              event.preventDefault();
              navigateList(event.key);
            }
            if (event.key === "Escape" && input) {
              event.stopPropagation();
              setHistoryQuery("");
            }
          }}
        />
      </div>
      {confirmDelete && (
        <DeleteSessionDialog
          target={confirmDelete}
          busy={busy}
          error={deleteError}
          onCancel={() => {
            setConfirmDelete(null);
            setDeleteError("");
          }}
          onConfirm={() => void remove(confirmDelete)}
        />
      )}
      {confirmImport && (
        <ImportSessionDialog
          session={confirmImport}
          workspace={currentWorkspace?.path}
          error={importError}
          busy={busy}
          onCancel={() => setConfirmImport(null)}
          onRetry={() => void openOriginalProject(confirmImport)}
          onImport={() => {
            setConfirmImport(null);
            void importSession({ ...confirmImport, workspaceId: ws }, true);
          }}
        />
      )}
      <div
        className="history-list scrollbar-sleek"
        ref={setScroll}
        onScroll={(event) => {
          lastVisit.top = event.currentTarget.scrollTop;
        }}
        onKeyDown={(event) => {
          if (
            (event.key === "ArrowUp" || event.key === "ArrowDown") &&
            (event.target as HTMLElement).matches(".history-name")
          ) {
            event.preventDefault();
            navigateList(event.key, true);
          }
        }}
      >
        <VirtualizedList
          rows={display}
          getRowKey={displayRowKey}
          scrollElement={scroll}
          estimateRowHeight={estimateRowHeight}
          activeRowKey={cursor || undefined}
          revealOnce
          overscan={6}
          renderRow={(row) =>
            row.kind === "group" ? (
              <button
                key={row.key}
                type="button"
                data-history-group=""
                data-history-section={row.section || undefined}
                className="history-group"
                aria-expanded={!collapsed.has(row.key)}
                onClick={() =>
                  setCollapsed((previous) => {
                    const next = new Set(previous);
                    if (!next.delete(row.key)) next.add(row.key);
                    return next;
                  })
                }
              >
                <ChevronRight data-open={!collapsed.has(row.key) || undefined} />
                {!row.section && (view.group === "project" || view.group === "workspace") && projects[row.first.projectId] && (
                  <ProjectBadge project={projects[row.first.projectId]} className="size-4" />
                )}
                <span className="truncate">{row.label}</span>
                {!row.section && row.workspace && <WorkspaceKind workspace={row.workspace} />}
                <span className="grow" />
                <small>{row.count}</small>
              </button>
            ) : (
              renderSession(row)
            )
          }
        />
        {!loading && !error && display.length === 0 && (
          <div className="history-empty">
            <History />
            <span>{query ? msg("No sessions match this search") : msg("No sessions found")}</span>
            {!view.disk && (
              <Button variant="outline" size="sm" onClick={() => updateView({ disk: true })}>
                {msg("Include sessions from disk")}
              </Button>
            )}
            {narrowed && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setHistoryQuery("");
                  setHistoryScope("all");
                  updateView({ agents: null, hideEmpty: false });
                }}
              >
                {msg("Clear filters")}
              </Button>
            )}
          </div>
        )}
        {waiting && (
          <SkeletonRows label={msg("Scanning sessions…")} rows={9} icon detail trailing className="px-3" />
        )}
        {error && <p role="alert">{error.message}</p>}
      </div>
    </section>
  );
}
