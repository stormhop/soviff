import { useLanguage } from "../../shared/i18n/language";
import { currentLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { SessionHistoryRow, timeAgo, type WorktreeStatus } from "./SessionHistoryRow";
import { SessionScanStrip, type ScanStatus } from "./SessionScanStrip";
import { apply, currentLayout, loadLayout, makeTab, useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { openWorkspace } from "../sidebar/ui/WorkspaceMenu";
import { LoaderCircle, Server } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { Button } from "../../shared/ui/button";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, History, Search, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../shared/api/client";
import { useProvidersQuery } from "../../shared/api/query-client";
import { agentKind } from "../../entities/provider/model/types";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type { ThreadSnapshot } from "../../entities/session/model/types";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { reduceProjects, useProjectsStore } from "../../entities/project/model/projects-store";
import { reduceWorkspaces } from "../../entities/workspace/model/workspaces-store";
import { openSidebarTab } from "./tabs";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { SessionOptions, SessionSort, useSessionView } from "./SessionViewOptions";
import { copyText } from "../../shared/lib/clipboard";
import { wakeWorkspaces } from "../../shared/api/workspaces";

type Scope = "workspace" | "project" | "all";
const displayRowKey = (r: { key: string }) => r.key;
type AgentSession = {
  id: string;
  agent: "codex" | "claude" | "antigravity";
  path: string;
  cwd: string;
  branch?: string;
  model?: string;
  title: string;
  preview: string;
  latestMessage?: string;
  evidence?: string;
  messages: number;
  createdAt: string;
  updatedAt: string;
  chatId?: string;
  workspaceId?: string;
};
type ChatHit = {
  id: string;
  title: string;
  provider: string;
  model: string;
  updatedAt: string;
  workspaceId: string;
  createdAt: string;
  folder: string;
  hasMessages: boolean;
  preview: string;
  latestMessage?: string;
  evidence?: string;
  relevance?: number;
};
type Metadata = {
  folder: string;
  projectId: string;
  created: string;
  preview: string;
  latestMessage?: string;
  evidence?: string;
  hasMessages: boolean;
  relevance: number;
};
export type Row = Metadata &
  (
    | {
        key: string;
        kind: "chat";
        id: string;
        workspaceId: string;
        title: string;
        agent: string;
        when: string;
        meta: string;
      }
    | {
        key: string;
        kind: "agent";
        session: AgentSession;
        title: string;
        agent: string;
        when: string;
        meta: string;
      }
  );

const scopes: Scope[] = ["workspace", "project", "all"];

export function relativeTime(iso: string, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return msg("now");
  if (s < 3600) return Math.floor(s / 60) + msg("m");
  if (s < 86400) return Math.floor(s / 3600) + msg("h");
  if (s < 172800) return msg("yesterday");
  if (s < 604800) return Math.floor(s / 86400) + msg("d");
  return new Date(t).toLocaleDateString(currentLanguage(), { month: "short", day: "numeric" });
}

export function resumeCommand(s: Pick<AgentSession, "agent" | "id">) {
  if (s.agent === "codex") return "codex resume " + s.id;
  if (s.agent === "antigravity") return "agy --resume " + s.id;
  return "claude --resume " + s.id;
}

export function Sessions({ ws }: { ws: string }) {
  const language = useLanguage();
  const client = useQueryClient();
  const [scope, setScope] = useState<Scope>(() => {
    try {
      const saved = localStorage.getItem("soviff.sessions.scope") as Scope;
      return scopes.includes(saved) ? saved : "workspace";
    } catch {
      return "workspace";
    }
  });
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<
    | { kind: "chat"; id: string; title: string }
    | { kind: "agent"; path: string; title: string; agent: string }
    | null
  >(null);
  const [confirmImport, setConfirmImport] = useState<AgentSession | null>(null);
  const [importError, setImportError] = useState("");
  const providers = useProvidersQuery();
  const defaultProvider = useSettingsStore((state) => state.settings.provider);
  const workspaces = useWorkspacesStore((state) => state.byId);
  const projects = useProjectsStore((state) => state.byId);
  const currentWorkspace = workspaces[ws];
  const [view, updateView] = useSessionView();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(input.trim()), 200);
    return () => window.clearTimeout(t);
  }, [input]);
  const chats = useQuery({
    queryKey: ["sessions", ws, scope, query],
    queryFn: ({ signal }) =>
      api<ChatHit[]>("sessions/search", { workspaceId: ws, action: scope, query }, signal),
    staleTime: 0,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === ws ? prev : undefined),
  });
  const agents = useQuery({
    queryKey: ["agent-sessions", ws, scope, query],
    queryFn: ({ signal }) =>
      api<AgentSession[]>("sessions/agents", { workspaceId: ws, action: scope, query }, signal),
    staleTime: 0,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === ws ? prev : undefined),
  });
  const scan = useQuery({
    queryKey: ["agent-sessions-scan", ws],
    queryFn: ({ signal }) => api<ScanStatus>("sessions/scan", { workspaceId: ws }, signal),
    enabled: !!ws,
    placeholderData: (prev) => prev,
  });
  useEffect(() => {
    if (ws && agents.dataUpdatedAt && !agents.isFetching) {
      void scan.refetch();
    }
  }, [ws, agents.dataUpdatedAt, agents.isFetching]);
  const tabsByWorktree = useTabsStore((state) => state.tabsByWorktree);
  const kindOf = (provider: string) => {
    const found = providers.data?.find((p) => p.id === provider);
    return found ? agentKind(found) : provider;
  };
  const rows = useMemo<Row[]>(() => {
    const chatIds = new Set((chats.data ?? []).map((c) => c.id));
    const out: Row[] = (chats.data ?? []).map((c) => ({
      key: "chat:" + c.id,
      kind: "chat",
      id: c.id,
      workspaceId: c.workspaceId,
      folder: c.folder,
      projectId: workspaces[c.workspaceId]?.projectId || "",
      created: c.createdAt,
      preview: c.preview,
      latestMessage: c.latestMessage,
      evidence: c.evidence,
      hasMessages: c.hasMessages,
      relevance: c.relevance ?? 0,
      title: c.title || msg("Untitled chat"),
      agent: kindOf(c.provider || defaultProvider),
      when: c.updatedAt,
      meta: c.model,
    }));
    for (const s of agents.data ?? []) {
      if (s.chatId && chatIds.has(s.chatId)) continue;
      out.push({
        key: "agent:" + s.agent + ":" + s.id,
        kind: "agent",
        session: s,
        folder: s.cwd,
        projectId: s.workspaceId ? workspaces[s.workspaceId]?.projectId || "" : "",
        created: s.createdAt,
        preview: s.preview,
        latestMessage: s.latestMessage,
        evidence: s.evidence,
        hasMessages: s.messages > 0,
        relevance:
          s.title.toLowerCase() === query.toLowerCase()
            ? 3
            : s.title.toLowerCase().includes(query.toLowerCase())
              ? 2
              : 0,
        title: s.title || msg("Untitled session"),
        agent: s.agent,
        when: s.updatedAt,
        meta: [s.cwd.split("/").pop(), s.branch].filter(Boolean).join(" · "),
      });
    }
    return out;
  }, [language, chats.data, agents.data, providers.data, defaultProvider, workspaces, query]);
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
    for (const row of rows) if (!labels.has(row.agent)) labels.set(row.agent, row.agent || "Agent");
    return [...labels].map(([id, label]) => ({ id, label }));
  }, [rows, providers.data]);
  const filtered = useMemo(() => {
    const list = rows.filter(
      (row) =>
        (!view.agents || view.agents.includes(row.agent)) && (query || !view.hideEmpty || row.hasMessages),
    );
    const key = !query && view.sort === "created" ? "created" : "when";
    return list.sort(
      (a, b) =>
        (query && view.searchSort === "relevance" ? b.relevance - a.relevance : 0) ||
        Date.parse(b[key]) - Date.parse(a[key]) ||
        a.key.localeCompare(b.key),
    );
  }, [rows, view, query]);
  type Group = { kind: "group"; key: string; label: string; count: number };
  const display = useMemo<(Row | Group)[]>(() => {
    if (query) return filtered;
    const groups = new Map<string, { label: string; items: Row[] }>();
    for (const row of view.depth ? filtered.slice(0, view.depth) : filtered) {
      const project = projects[row.projectId];
      const pathName = row.folder.split(/[\\/]/).filter(Boolean).at(-1) || row.folder;
      const label =
        view.group === "agent"
          ? agentChoices.find((c) => c.id === row.agent)?.label || row.agent
          : view.group === "project"
            ? project?.displayName || pathName
            : row.folder;
      const key =
        view.group +
        ":" +
        (view.group === "agent"
          ? row.agent
          : view.group === "folder"
            ? row.folder
            : project?.id || row.folder);
      const group = groups.get(key) ?? { label, items: [] };
      group.items.push(row);
      groups.set(key, group);
    }
    const result: (Row | Group)[] = [];
    for (const [key, { label, items }] of groups) {
      result.push({ kind: "group", key, label: label || msg("Unknown folder"), count: items.length });
      if (!collapsed.has(key)) result.push(...items);
    }
    return result;
  }, [language, filtered, projects, view.depth, view.group, agentChoices, collapsed, query]);

  async function ensureOwner(workspaceId: string) {
    if (!workspaceId) throw new Error(msg("The original workspace is unavailable."));
    let available = await api<Workspace[]>("workspaces/list", {});
    let workspace = available.find((item) => item.id === workspaceId);
    if (!workspace || workspace.isArchived) {
      await api("workspace/restore", { id: workspaceId });
      available = await api<Workspace[]>("workspaces/list", {});
      workspace = available.find((item) => item.id === workspaceId);
    }
    if (!workspace || workspace.isArchived) throw new Error(msg("The original workspace is unavailable."));
    if (workspace.isSleeping) {
      await wakeWorkspaces([workspaceId]);
      available = await api<Workspace[]>("workspaces/list", {});
    }
    reduceProjects([], await api<Project[]>("projects/list"));
    reduceWorkspaces([], available);
  }
  async function openChat(id: string, title: string, workspaceId: string) {
    try {
      await ensureOwner(workspaceId);
      await openSidebarTab(workspaceId, "agent-session", id, title);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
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
      useThreadsStore.getState().hydrateSnapshot(snap);
      if (snap.thread.workspaceId === targetWorkspaceId)
        await openSidebarTab(targetWorkspaceId, "agent-session", snap.thread.id, snap.thread.title);
      else await openChat(snap.thread.id, snap.thread.title, snap.thread.workspaceId || "");
      setOpen("");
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
      const owner = await api<Workspace>("sessions/original-workspace", { workspaceId: ws, path: s.path });
      const [projects, workspaces] = await Promise.all([
        api<Project[]>("projects/list"),
        api<Workspace[]>("workspaces/list"),
      ]);
      reduceProjects([], projects);
      reduceWorkspaces([], workspaces);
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
      await openChat(snap.thread.id, snap.thread.title, snap.thread.workspaceId || "");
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
      const target = s.workspaceId || (await api<Workspace>("sessions/original-workspace", { workspaceId: ws, path: s.path })).id;
      await ensureOwner(target);
      const imported = await api<ThreadSnapshot>("sessions/import", { workspaceId: target, path: s.path });
      useThreadsStore.getState().hydrateSnapshot(imported);
      const snap = await api<ThreadSnapshot>("thread/handoff", { id: imported.thread.id, provider });
      useThreadsStore.getState().hydrateSnapshot(snap);
      await openChat(snap.thread.id, snap.thread.title, snap.thread.workspaceId || target);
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
      const target = s.workspaceId || (await api<Workspace>("sessions/original-workspace", { workspaceId: ws, path: s.path })).id;
      await ensureOwner(target);
      await loadLayout(target);
      const layout = currentLayout(target);
      if (!layout) throw new Error(msg("The workspace layout is unavailable."));
      const id = crypto.randomUUID();
      const title = s.agent === "codex" ? msg("Codex") : s.agent === "antigravity" ? msg("Antigravity") : msg("Claude");
      await api("pty/open", { workspaceId: target, id, title, command: resumeCommand(s) });
      const tab = makeTab(target, layout.activeGroupId, "terminal", id, title);
      apply(target, { type: "open", tab });
      useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: target, tabId: tab.id });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const openPaneByChatId = useMemo(() => {
    const map = new Map<string, string>();
    for (const [workspaceId, tabs] of Object.entries(tabsByWorktree)) {
      for (const tab of tabs) {
        if (tab.contentType === "agent-session" && !map.has(tab.entityId)) {
          map.set(tab.entityId, workspaceId);
        }
      }
    }
    return map;
  }, [tabsByWorktree]);
  const agentLabelById = useMemo(
    () => new Map(agentChoices.map((choice) => [choice.id, choice.label])),
    [agentChoices],
  );
  const providersByExcludedAgent = useMemo(() => {
    const list = providers.data ?? [];
    const byAgent = new Map<string, typeof list>();
    for (const choice of agentChoices) {
      byAgent.set(choice.id, list.filter((p) => agentKind(p) !== choice.id));
    }
    return byAgent;
  }, [providers.data, agentChoices]);
  async function remove(
    target:
      | { kind: "chat"; id: string; title: string }
      | { kind: "agent"; path: string; title: string; agent: string },
  ) {
    setBusy(true);
    try {
      if (target.kind === "chat") {
        await api("thread/delete", { id: target.id });
        void client.invalidateQueries({ queryKey: ["sessions"] });
      } else {
        await api("sessions/delete", { workspaceId: ws, path: target.path });
        void client.invalidateQueries({ queryKey: ["agent-sessions"] });
        void client.invalidateQueries({ queryKey: ["agent-sessions-scan"] });
        void client.invalidateQueries({ queryKey: ["sessions"] });
      }
      setConfirmDelete(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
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
    (r: (typeof display)[number]) => (r.kind === "group" ? 32 : scope === "workspace" ? 98 : 118),
    [scope],
  );
  const loading = chats.isLoading || agents.isLoading;
  const { refresh, refreshing } = useRefresh(() => Promise.all([chats.refetch(), agents.refetch()]), chats.isFetching || agents.isFetching);
  return (
    <>
      <div className="@container/sessions-header shrink-0 border-b border-sidebar-border px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-foreground">
              <span className="hidden @[320px]/sessions-header:inline">{msg("Agent Session History")}</span>
              <span className="@[320px]/sessions-header:hidden">{msg("Agents")}</span>
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              {query || chats.isSuccess || agents.isSuccess ? msg("Indexed history") : msg("Resume past sessions")}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 max-w-24 shrink-0 gap-1 px-1.5 text-[11px] font-medium text-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground @max-[290px]/sessions-header:max-w-[72px] @max-[260px]/sessions-header:w-6 @max-[260px]/sessions-header:max-w-6 @max-[260px]/sessions-header:gap-0 @max-[260px]/sessions-header:px-0"
                  aria-label={msg("Session History host: Local")}
                >
                  <Server className="size-3 shrink-0" />
                  <span className="min-w-0 truncate @max-[260px]/sessions-header:hidden">{msg("Local")}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={6} className="w-44">
                <DropdownMenuLabel>{msg("Host")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value="local">
                  <DropdownMenuRadioItem value="local">{msg("Local")}</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <SessionOptions view={view} update={updateView} choices={agentChoices} searching={!!query} />
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-6"
              aria-label={msg("Refresh session history")}
              aria-busy={refreshing}
              disabled={refreshing} onClick={() => void refresh()}
            >
              <RefreshIcon busy={refreshing} className="size-3" />
            </Button>
          </div>
        </div>
        <div
          className="mt-2 flex h-7 w-full items-stretch gap-0.5 overflow-hidden rounded-md border border-sidebar-border bg-sidebar-accent/35 p-0.5 shadow-xs"
          role="group"
          aria-label={msg("Session scope")}
        >
          {scopes.map((s) => (
            <button
              key={s}
              className="h-full min-w-0 flex-auto truncate rounded-[4px] border border-transparent bg-transparent px-2 text-[11px] font-medium leading-none text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground aria-pressed:border-sidebar-border/80 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs aria-pressed:hover:bg-background"
              aria-pressed={scope === s}
              onClick={() => {
                if (s !== scope) {
                  void client.cancelQueries({ queryKey: ["sessions", ws, scope] });
                  void client.cancelQueries({ queryKey: ["agent-sessions", ws, scope] });
                  setScope(s);
                  try {
                    localStorage.setItem("soviff.sessions.scope", s);
                  } catch {}
                } else {
                  void refresh();
                }
              }}
            >
              {s === "workspace" ? msg("Workspace") : s === "project" ? msg("Project") : msg("All")}
            </button>
          ))}
        </div>
        <label className="mt-2 flex h-8 items-center gap-1.5 rounded-md border border-sidebar-border bg-input/50 px-2 focus-within:border-sidebar-ring focus-within:ring-[2px] focus-within:ring-sidebar-ring/30">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="search"
            className="min-w-0 flex-1 bg-transparent py-1.5 text-xs outline-none"
            aria-label={msg("Search sessions")}
            placeholder={msg("Search sessions")}
            spellCheck={false}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setInput("");
              }
            }}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          {refreshing && query && <LoaderCircle className="size-3 animate-spin text-muted-foreground" />}
          {input && (
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-5 rounded-sm text-muted-foreground hover:text-foreground"
              aria-label={msg("Clear session search")}
              onClick={() => setInput("")}
            >
              <X className="size-3" />
            </Button>
          )}
        </label>
      </div>
      <SessionScanStrip status={scan.data} active={agents.isFetching} />
      <SessionSort view={view} update={updateView} searching={!!query} count={filtered.length} />
      {confirmDelete && (
        <div
          className="rs-banner error"
          role="alertdialog"
          aria-label={confirmDelete.kind === "chat" ? msg("Delete chat") : msg("Delete session")}
        >
          <span>
            {confirmDelete.kind === "chat"
              ? msg("Delete this chat? Its history cannot be restored.")
              : msg("Move this session to Trash? Its transcript file on disk will be removed.")}
          </span>
          <div className="rs-line">
            <button
              className="rs-btn danger"
              disabled={busy}
              onClick={() => void remove(confirmDelete)}
            >
              {msg("Delete")}
            </button>
            <button className="rs-btn" disabled={busy} onClick={() => setConfirmDelete(null)}>
              {msg("Cancel")}
            </button>
          </div>
        </div>
      )}
      {confirmImport && (
        <div className="rs-banner" role="alertdialog" aria-label={msg("Import session into this workspace")}>
          <span>{msg("Could not open the original directory ")}{confirmImport.cwd}{msg(". You can retry or import a copy into")}{" "}
            {currentWorkspace?.displayName || msg("the current workspace")}.
          </span>
          {importError && <span role="alert">{importError}</span>}
          <div className="rs-line">
            <button
              className="rs-btn primary"
              disabled={busy}
              onClick={() => void openOriginalProject(confirmImport)}
            >
              {msg("Open original project")}
            </button>
            <button
              className="rs-btn"
              disabled={busy}
              onClick={() => {
                const session = confirmImport;
                setConfirmImport(null);
                void importSession({ ...session, workspaceId: ws }, true);
              }}
            >
              {msg("Import into this workspace")}
            </button>
            <button className="rs-btn" onClick={() => setConfirmImport(null)}>{msg("Cancel")}</button>
          </div>
        </div>
      )}
      <div className="rs-scroll" ref={setScroll}>
        <VirtualizedList
          rows={display}
          getRowKey={displayRowKey}
          scrollElement={scroll}
          estimateRowHeight={estimateDisplayRowHeight}
          overscan={5}
          renderRow={(r) =>
            r.kind === "group" ? (
              <button
                key={r.key}
                type="button"
                data-history-group=""
                className="flex h-8 w-full items-center gap-2 border-y border-sidebar-border bg-sidebar-accent/60 px-3 text-left text-xs font-semibold text-foreground transition-colors hover:bg-sidebar-accent"
                aria-expanded={!collapsed.has(r.key)}
                onClick={() =>
                  setCollapsed((previous) => {
                    const next = new Set(previous);
                    if (!next.delete(r.key)) next.add(r.key);
                    return next;
                  })
                }
              >
                <ChevronRight
                  className={"size-3.5 shrink-0 text-foreground/80 transition-transform" + (collapsed.has(r.key) ? "" : " rotate-90")}
                />
                <span className="min-w-0 flex-1 truncate">{r.label}</span>
                <span className="rounded-full bg-background px-2 py-0.5 text-[11px] font-semibold tabular-nums leading-none text-foreground">
                  {r.count}
                </span>
              </button>
            ) : (
              (() => {
                const owner = r.kind === "chat" ? r.workspaceId : r.session.workspaceId || "";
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
                const rowProviders =
                  providersByExcludedAgent.get(r.agent) ??
                  (providers.data ?? []).filter((p) => agentKind(p) !== r.agent);
                return (
                  <SessionHistoryRow
                    key={r.key}
                    ws={ws}
                    row={r}
                    scope={scope}
                    expanded={open === r.key}
                    busy={busy}
                    age={timeAgo(r.when)}
                    agentLabel={agentLabelById.get(r.agent) || r.agent}
                    project={projects[r.projectId]}
                    workspace={workspace}
                    status={status}
                    originalPane={!!pane}
                    providers={rowProviders}
                    command={r.kind === "agent" ? resumeCommand(r.session) : undefined}
                    onToggle={() => setOpen((current) => (current === r.key ? "" : r.key))}
                    onOpen={() => {
                      if (r.kind === "chat") void openChat(r.id, r.title, r.workspaceId);
                      else void importSession(r.session);
                    }}
                    onResumeInNewChat={r.kind === "chat" ? () => void resume(r.id, r.workspaceId) : undefined}
                    onResumeInTerminal={r.kind === "agent" ? () => void resumeInTerminal(r.session) : undefined}
                    onHandoff={(provider) => {
                      if (r.kind === "chat") void resume(r.id, r.workspaceId, provider);
                      else void handoffAgentSession(r.session, provider);
                    }}
                    onJumpToPane={pane && chatId ? () => void openChat(chatId, r.title, pane) : undefined}
                    onJumpToWorktree={workspace && !workspace.isArchived ? () => openWorkspace(workspace.id) : undefined}
                    onDelete={
                      r.kind === "chat"
                        ? () => setConfirmDelete({ kind: "chat", id: r.id, title: r.title })
                        : () =>
                            setConfirmDelete({
                              kind: "agent",
                              path: r.session.path,
                              title: r.title,
                              agent: r.agent,
                            })
                    }
                    copy={copy}
                  />
                );
              })()
            )
          }
        />
        {!query && view.depth > 0 && filtered.length > view.depth && (
          <button className="history-show-more" onClick={() => updateView({ depth: view.depth + 250 })}>{msg("Show more")}</button>
        )}
        {!loading && display.length === 0 && (
          <div className="rs-empty">
            <History />
            <span>
              {query
                ? msg("No sessions match this search")
                : scope === "workspace"
                  ? msg("No sessions in this workspace yet")
                  : msg("No sessions found")}
            </span>
          </div>
        )}
        {loading && rows.length === 0 && <p>{msg("Scanning sessions…")}</p>}
        {(chats.error || agents.error) && (
          <p role="alert">{String(chats.error?.message ?? agents.error?.message)}</p>
        )}
      </div>
    </>
  );
}
