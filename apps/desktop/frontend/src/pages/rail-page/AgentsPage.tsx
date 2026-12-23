import { workspaceSettings } from "../../entities/space/model/spaces";
import { relativeTime } from "../../shared/lib/relative-time";
import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import {
  mergeSessions,
  groupSessions,
  type Row,
  type AgentSession,
  type ChatHit,
} from "./session-library";
import { SessionHistoryRow, type WorktreeStatus } from "./SessionHistoryRow";
import { SessionScanStrip, type ScanStatus } from "./SessionScanStrip";
import {
  apply,
  currentLayout,
  loadLayout,
  makeTab,
  takeClosedTab,
  useTabsStore,
} from "../../entities/workspace-layout/model/tabs-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { openWorkspace } from "../../widgets/sidebar/ui/WorkspaceMenu";
import { RailPage, RailPageHeader } from "./RailPage";
import {
  DeleteSessionDialog,
  ImportSessionDialog,
  type DeleteTarget,
} from "./SessionDialogs";
import { Hint } from "../../shared/ui/Hint";
import { AgentFilters, SessionSearch, type Source } from "./AgentFilters";
import { WorkspaceKind } from "../../widgets/sidebar/ui/WorkspaceKind";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../shared/ui/popover";
import "./agents.css";
import { Button } from "../../shared/ui/button";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronRight,
  PanelRight,
  History,
  Folder,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../shared/api/client";
import { useProvidersQuery } from "../../shared/api/query-client";
import { agentKind } from "../../entities/provider/model/types";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type { ThreadSnapshot } from "../../entities/session/model/types";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import type {
  Project,
  Workspace,
} from "../../entities/workspace/model/generated-workspace";
import {
  reduceProjects,
  useProjectsStore,
} from "../../entities/project/model/projects-store";
import { reduceWorkspaces } from "../../entities/workspace/model/workspaces-store";
import { openSidebarTab } from "../../widgets/right-sidebar/tabs";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import {
  SessionOptions,
  SessionSort,
  useSessionView,
} from "./SessionViewOptions";
import { copyText } from "../../shared/lib/clipboard";
import { wakeWorkspaces } from "../../shared/api/workspaces";

type Scope = "workspace" | "project" | "all";
const displayRowKey = (r: { key: string }) => r.key;
const scopes: Scope[] = ["workspace", "project", "all"];

export { relativeTime };

const validResumeId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(id);

export function resumeCommand(s: Pick<AgentSession, "agent" | "id">) {
  if (s.agent === "codex") return "codex resume " + s.id;
  if (s.agent === "antigravity") return "agy --resume " + s.id;
  return "claude --resume " + s.id;
}

const lastVisit = {
  key: "",
  source: "All" as Source,
  query: "",
  top: 0,
  collapsed: new Set<string>(),
  previews: {} as Partial<Record<Source, boolean>>,
};

export function AgentsPage() {
  const requested = useRouterStore((state) =>
    state.route.screen === "agents" ? state.route.workspaceId : undefined,
  );
  const ws = useWorkspacesStore((state) =>
    requested && state.byId[requested]
      ? requested
      : Object.values(state.byId).find(
          (workspace) =>
            !workspace.isArchived &&
            !workspace.isSleeping &&
            !workspace.prunable &&
            !workspace.pathUnavailable &&
            !workspace.archivedCheckout &&
            workspace.setupState !== "creating",
        )?.id,
  );
  return (
    <RailPage className="agents-page">
      <SessionHistory ws={ws ?? ""} />
    </RailPage>
  );
}

function SessionHistory({ ws }: { ws: string }) {
  const language = useLanguage();
  const client = useQueryClient();
  const [storedArea, setArea] = useState(() => {
    try {
      return localStorage.getItem("soviff.sessions.scope") || "all";
    } catch {
      return "all";
    }
  });
  const [source, setSource] = useState<Source>(lastVisit.source);
  const [input, setInput] = useState(lastVisit.query);
  const [query, setQuery] = useState(lastVisit.query);
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(lastVisit.key);
  const [compactPreview, setCompactPreview] = useState(false);
  const [previews, setPreviews] = useState(lastVisit.previews);
  const showPreview = previews[source] ?? source !== "Closed";
  function setShowPreview(value: boolean) {
    setPreviews((prev) => ({ ...prev, [source]: value }));
  }
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<DeleteTarget | null>(null);
  const [confirmImport, setConfirmImport] = useState<AgentSession | null>(null);
  const [importError, setImportError] = useState("");
  const providers = useProvidersQuery();
  const defaultProvider = useSettingsStore((state) => state.settings.provider);
  const workspaces = useWorkspacesStore((state) => state.byId);
  const projects = useProjectsStore((state) => state.byId);
  const currentWorkspace = workspaces[ws];
  const area = storedArea.startsWith("project:")
    ? projects[storedArea.slice(8)]
      ? storedArea
      : "all"
    : ws && scopes.includes(storedArea as Scope)
      ? storedArea
      : "all";
  const scope: Scope = area.startsWith("project:") ? "all" : (area as Scope);
  const newWorkspace =
    area.startsWith("project:") && currentWorkspace?.projectId !== area.slice(8)
      ? Object.values(workspaces).find(
          (w) => w.projectId === area.slice(8) && w.isMain,
        )
      : currentWorkspace;
  const scopeId = scope === "all" ? "" : ws;
  const [view, updateView] = useSessionView();
  const [collapsed, setCollapsed] = useState(lastVisit.collapsed);
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(input.trim()), 200);
    return () => window.clearTimeout(t);
  }, [input]);
  const chats = useQuery({
    queryKey: ["sessions", scopeId, scope, query],
    queryFn: ({ signal }) =>
      api<ChatHit[]>(
        "sessions/search",
        { workspaceId: ws, action: scope, query },
        signal,
      ),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === scopeId && previousQuery?.queryKey[2] === scope
        ? previous
        : undefined,
    staleTime: 0,
    gcTime: query ? 30_000 : 300_000,
  });
  const agents = useQuery({
    queryKey: ["agent-sessions", scopeId, scope, query],
    queryFn: ({ signal }) =>
      api<AgentSession[]>(
        "sessions/agents",
        { workspaceId: ws, action: scope, query },
        signal,
      ),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === scopeId && previousQuery?.queryKey[2] === scope
        ? previous
        : undefined,
    staleTime: 0,
    gcTime: query ? 30_000 : 300_000,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const scan = useQuery({
    queryKey: ["agent-sessions-scan", agents.dataUpdatedAt],
    enabled: settingsOpen,
    gcTime: 0,
    queryFn: ({ signal }) =>
      api<ScanStatus>("sessions/scan", { workspaceId: ws }, signal),

    placeholderData: (prev) => prev,
  });
  const tabsByWorktree = useTabsStore((state) => state.tabsByWorktree);
  const rows = useMemo(
    () =>
      mergeSessions(
        chats.data ?? [],
        agents.data ?? [],
        providers.data ?? [],
        defaultProvider,
        workspaces,
        query,
      ),
    [
      language,
      chats.data,
      agents.data,
      providers.data,
      defaultProvider,
      workspaces,
      query,
    ],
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
        if (tab.contentType === "agent-session" && !map.has(tab.entityId)) {
          map.set(tab.entityId, workspaceId);
        }
      }
    }
    return map;
  }, [tabsByWorktree, rows]);
  const matching = useMemo(() => {
    const list = rows.filter(
      (row) =>
        (!area.startsWith("project:") || row.projectId === area.slice(8)) &&
        (!view.agents || view.agents.includes(row.agent)) &&
        (!view.hideEmpty || row.hasMessages),
    );
    const key = !query && view.sort === "created" ? "created" : "updated";
    return list.sort(
      (a, b) =>
        (query && view.searchSort === "relevance"
          ? b.relevance - a.relevance
          : 0) ||
        b[key] - a[key] ||
        a.key.localeCompare(b.key),
    );
  }, [rows, view, query, area]);
  const buckets = useMemo(() => {
    const groups: Record<Source, Row[]> = {
      All: matching,
      Opened: [],
      Closed: [],
      "From disk": [],
    };
    for (const row of matching) {
      const bucket =
        row.kind === "agent"
          ? "From disk"
          : openPaneByChatId.has(row.id)
            ? "Opened"
            : "Closed";
      groups[bucket].push(row);
      if (row.kind === "chat" && row.disk) groups["From disk"].push(row);
    }
    return groups;
  }, [matching, openPaneByChatId]);
  const filtered = buckets[source];
  const group = view.group === "auto" ? (source === "Closed" ? "none" : "workspace") : view.group;
  const display = useMemo(
    () =>
      groupSessions(
        filtered,
        { ...view, group },
        projects,
        workspaces,
        agentChoices,
        collapsed,
        query,
      ),
    [
      language,
      filtered,
      projects,
      view,
      group,
      agentChoices,
      collapsed,
      query,
      workspaces,
    ],
  );

  async function ensureOwner(workspaceId: string) {
    if (!workspaceId)
      throw new Error(msg("The original workspace is unavailable."));
    let available = await api<Workspace[]>("workspaces/list", {});
    let workspace = available.find((item) => item.id === workspaceId);
    if (!workspace || workspace.isArchived) {
      await api("workspace/restore", { id: workspaceId });
      available = await api<Workspace[]>("workspaces/list", {});
      workspace = available.find((item) => item.id === workspaceId);
    }
    if (workspace?.isSleeping) {
      await wakeWorkspaces([workspaceId]);
      available = await api<Workspace[]>("workspaces/list", {});
      workspace = available.find((item) => item.id === workspaceId);
    }
    if (
      !workspace ||
      workspace.isArchived ||
      workspace.isSleeping ||
      workspace.prunable ||
      workspace.pathUnavailable ||
      workspace.archivedCheckout ||
      workspace.setupState === "creating"
    )
      throw new Error(msg("The original workspace is unavailable."));
    if (!useProjectsStore.getState().byId[workspace.projectId])
      reduceProjects([], await api<Project[]>("projects/list"));
    reduceWorkspaces([], available);
  }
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
    setOpen(row.key);
    if (row.kind === "chat")
      void openChat(row.id, row.title, row.workspaceId, row.archived);
    else if (row.session.chatId && row.session.workspaceId)
      void openChat(row.session.chatId, row.title, row.session.workspaceId);
    else if (row.hasMessages) void importSession(row.session);
  }
  function linkSession(session: AgentSession, snapshot: ThreadSnapshot) {
    const { id, workspaceId } = snapshot.thread;
    client.setQueriesData<AgentSession[]>(
      { queryKey: ["agent-sessions"] },
      (sessions) =>
        sessions?.map((item) =>
          item.path === session.path
            ? { ...item, chatId: id, workspaceId }
            : item,
        ),
    );
    useThreadsStore.getState().hydrateSnapshot(snapshot);
    setOpen("chat:" + id);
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
  const agentLabelById = useMemo(
    () => new Map(agentChoices.map((choice) => [choice.id, choice.label])),
    [agentChoices],
  );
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
      setCompactPreview(false);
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
  const estimateDisplayRowHeight = useCallback(
    (r: (typeof display)[number]) => (r.kind === "group" ? 30 : 45),
    [],
  );
  const loading = chats.isLoading || agents.isLoading;
  const { refresh, refreshing } = useRefresh(
    () => Promise.all([chats.refetch(), agents.refetch()]),
    chats.isFetching || agents.isFetching,
  );
  const selected = useMemo(
    () =>
      display.find(
        (row): row is Row => row.kind !== "group" && row.key === open,
      ) ?? display.find((row): row is Row => row.kind !== "group"),
    [display, open],
  );
  const filterKey = JSON.stringify([
    area,
    source,
    query,
    view.agents,
    view.group,
    view.hideEmpty,
    view.sort,
    view.searchSort,
  ]);
  const previousFilter = useRef(filterKey);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!scroll) return;
    if (previousFilter.current !== filterKey) {
      scroll.scrollTop = 0;
      previousFilter.current = filterKey;
      restored.current = true;
      setCompactPreview(false);
    } else if (!loading && !restored.current) {
      restored.current = true;
      scroll.scrollTop = lastVisit.top;
    }
  }, [scroll, filterKey, loading]);
  useLayoutEffect(() => {
    Object.assign(lastVisit, { key: open, source, query, collapsed, previews });
  }, [open, source, query, collapsed, previews]);
  function choose(key: string) {
    setOpen(key);
    setShowPreview(true);
    setCompactPreview(true);
  }
  function navigateList(key: string, focus = false) {
    if (input.trim() !== query || !selected) return;
    if (key === "Enter") {
      openSession(selected);
      return;
    }
    const step = key === "ArrowUp" ? -1 : 1;
    let index = display.indexOf(selected) + step;
    while (display[index]?.kind === "group") index += step;
    const next = display[index];
    if (!next) return;
    setOpen(next.key);
    requestAnimationFrame(() => {
      const button = scroll?.querySelector<HTMLButtonElement>(
        '.agents-row[data-session-key="' + CSS.escape(next.key) + '"] .agents-name',
      );
      button?.scrollIntoView({ block: "nearest" });
      if (focus) button?.focus({ preventScroll: true });
    });
  }
  function changeArea(value: string) {
    setArea(value);
    try {
      localStorage.setItem("soviff.sessions.scope", value);
    } catch {}
  }
  async function newChat() {
    if (!newWorkspace) return;
    setBusy(true);
    try {
      const workspaceId = newWorkspace.id;
      await ensureOwner(workspaceId);
      const chat = await api<{ id: string; title: string }>("chat/create", {
        workspaceId,
        provider: workspaceSettings(workspaceId).provider,
        title: "New chat",
      });
      await openSidebarTab(workspaceId, "agent-session", chat.id, chat.title);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setBusy(false);
    }
  }
  function renderSession(r: Row, preview = false) {
    const owner =
      r.kind === "chat" ? r.workspaceId : r.session.workspaceId || "";
    const workspace = owner ? workspaces[owner] : undefined;
    const status: WorktreeStatus = !workspace
      ? "missing"
      : owner === ws
        ? "current"
        : workspace.isArchived
          ? "archived"
          : "active";
    const chatId = r.kind === "chat" ? r.id : r.session.chatId;
    const pane = chatId ? openPaneByChatId.get(chatId) : undefined;
    const disk = r.kind === "chat" ? r.disk : r.session;
    const rowProviders =
      providersByExcludedAgent.get(r.agent) ??
      (providers.data ?? []).filter((p) => agentKind(p) !== r.agent);
    return (
      <SessionHistoryRow
        key={r.key}
        ws={ws}
        row={r}
        showLocation={!!query || group === "agent" || group === "none"}
        closed={source === "Closed"}
        includeContext={group === "none" && !query}
        selected={selected?.key === r.key && (showPreview || open === r.key)}
        onBack={() => setCompactPreview(false)}
        expanded={showPreview && selected?.key === r.key}
        preview={preview}
        busy={busy}
        age={relativeTime(r.when)}
        agentLabel={agentLabelById.get(r.agent) || r.agent}
        project={projects[r.projectId]}
        workspace={workspace}
        status={status}
        originalPane={!!pane}
        providers={rowProviders}
        command={
          disk && validResumeId(disk.id) ? resumeCommand(disk) : undefined
        }
        onToggle={() => choose(r.key)}
        onOpen={() => openSession(r)}
        onResumeInNewChat={
          r.kind === "chat" ? () => void resume(r.id, r.workspaceId) : undefined
        }
        onResumeInTerminal={
          disk && validResumeId(disk.id)
            ? () => void resumeInTerminal(disk)
            : undefined
        }
        onHandoff={(provider) => {
          if (r.kind === "chat") void resume(r.id, r.workspaceId, provider);
          else void handoffAgentSession(r.session, provider);
        }}
        onJumpToPane={
          pane && chatId
            ? () => void openChat(chatId, r.title, pane)
            : undefined
        }
        onJumpToWorktree={
          workspace && !workspace.isArchived && !workspace.isSleeping
            ? () => openWorkspace(workspace.id)
            : undefined
        }
        onDelete={
          r.kind === "chat"
            ? () => setConfirmDelete({ kind: "chat", chat: r })
            : undefined
        }
        onTrash={
          disk
            ? () => setConfirmDelete({ kind: "disk", session: disk })
            : undefined
        }
        copy={copy}
      />
    );
  }
  return (
    <>
      <RailPageHeader title={msg("Agents")}>
        <Hint label={showPreview ? msg("Hide preview") : msg("Show preview")}>
          <Button
            className="agents-preview-toggle"
            size="icon-toolbar"
            variant="ghost-muted"
            aria-pressed={showPreview}
            aria-label={showPreview ? msg("Hide preview") : msg("Show preview")}
            onClick={() => setShowPreview(!showPreview)}
          >
            <PanelRight />
          </Button>
        </Hint>
        {newWorkspace && (
          <Hint label={newWorkspace.path}>
            <Button
              size="toolbar"
              disabled={busy}
              onClick={() => void newChat()}
              aria-label={msg("New chat")}
            >
              <Plus />
              <span>{msg("New chat")}</span>
            </Button>
          </Hint>
        )}
        {ws && (
          <Hint label={msg("Back to workspace")}>
            <Button
              size="toolbar"
              variant="ghost-muted"
              aria-label={msg("Back to workspace")}
              onClick={() => openWorkspace(ws)}
            >
              <ArrowLeft />
              <span>{msg("Back to workspace")}</span>
            </Button>
          </Hint>
        )}
        <Hint label={msg("Refresh session history")}>
          <Button
            size="icon-toolbar"
            variant="ghost-muted"
            aria-label={msg("Refresh session history")}
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshIcon busy={refreshing} />
          </Button>
        </Hint>
      </RailPageHeader>
      <AgentFilters
        source={source}
        onSource={setSource}
        counts={{
          All: matching.length,
          Opened: buckets.Opened.length,
          Closed: buckets.Closed.length,
          "From disk": buckets["From disk"].length,
        }}
        projects={Object.values(projects)}
        current={!!ws}
        scope={area}
        onScope={changeArea}
      >
        <SessionOptions
          view={view}
          update={updateView}
          choices={agentChoices}
          searching={!!query}
        />
        <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
          <PopoverTrigger asChild>
            <Button size="icon-toolbar" variant="ghost-muted" aria-label={msg("Session history settings")}>
              <SlidersHorizontal />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-2">
            <SessionSort
              view={view}
              update={updateView}
              searching={!!query}
              count={filtered.length}
            />
            <SessionScanStrip status={scan.data} active={agents.isFetching} />
          </PopoverContent>
        </Popover>
        <SessionSearch input={input} onInput={setInput} onNavigate={navigateList} />
      </AgentFilters>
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
        className="agents-body"
        data-preview={!!selected && compactPreview && showPreview}
      >
        <div
          className="agents-list"
          ref={setScroll}
          onScroll={(event) => {
            lastVisit.top = event.currentTarget.scrollTop;
          }}
          onKeyDown={(event) => {
            if (
              (event.key === "ArrowUp" || event.key === "ArrowDown") &&
              (event.target as HTMLElement).matches(".agents-name")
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
            estimateRowHeight={estimateDisplayRowHeight}
            activeRowKey={selected?.key}
            revealOnce
            overscan={6}
            renderRow={(r) =>
              r.kind === "group" ? (
                <button
                  key={r.key}
                  type="button"
                  data-history-group=""
                  className="agents-group"
                  aria-expanded={!collapsed.has(r.key)}
                  onClick={() =>
                    setCollapsed((previous) => {
                      const next = new Set(previous);
                      if (!next.delete(r.key)) next.add(r.key);
                      return next;
                    })
                  }
                >
                  {view.group === "agent" ? null : projects[
                      r.first.projectId
                    ] ? (
                    <ProjectBadge
                      project={projects[r.first.projectId]}
                      className="size-4"
                    />
                  ) : (
                    <Folder size={14} />
                  )}
                  <ChevronRight
                    className={
                      "size-3.5 shrink-0 text-foreground/80 transition-transform" +
                      (collapsed.has(r.key) ? "" : " rotate-90")
                    }
                  />
                  <span className="min-w-0 truncate">{r.label}</span>
                  {r.workspace && (
                    <>
                      <WorkspaceKind workspace={r.workspace} />
                      {r.workspace.branch &&
                        !r.label.endsWith(r.workspace.branch) && (
                          <small>{r.workspace.branch}</small>
                        )}
                    </>
                  )}
                  <span className="grow" />
                  <span className="rounded-full bg-background px-2 py-0.5 text-2xs font-semibold tabular-nums leading-none text-foreground">
                    {r.count}
                  </span>
                </button>
              ) : (
                renderSession(r)
              )
            }
          />
          {!query && view.depth > 0 && filtered.length > view.depth && (
            <button
              className="history-show-more"
              onClick={() => updateView({ depth: view.depth + 250 })}
            >
              {msg("Show more")}
            </button>
          )}
          {!loading &&
            !chats.error &&
            !agents.error &&
            display.length === 0 && (
              <div className="agents-empty">
                <History />
                <span>
                  {query
                    ? msg("No sessions match this search")
                    : scope === "workspace"
                      ? msg("No sessions in this workspace yet")
                      : msg("No sessions found")}
                </span>
                {(area !== "all" ||
                  source !== "All" ||
                  input ||
                  view.agents ||
                  view.hideEmpty) && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setInput("");
                      setSource("All");
                      changeArea("all");
                      updateView({ agents: null, hideEmpty: false });
                    }}
                  >
                    {msg("Clear filters")}
                  </Button>
                )}
              </div>
            )}
          {loading && rows.length === 0 && <p className="loading-cue">{msg("Scanning sessions…")}</p>}
          {(chats.error || agents.error) && (
            <p role="alert">
              {String(chats.error?.message ?? agents.error?.message)}
            </p>
          )}
        </div>
        {selected && showPreview && renderSession(selected, true)}
      </div>
    </>
  );
}
