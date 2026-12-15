import { msg } from "../../../shared/i18n/use-translate";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { api } from "../../../shared/api/client";
import {
  emptyLayout,
  restoreTerminalLabels,
  transition,
  type Action,
  type WorkspaceLayout,
  type Tab,
} from "./layout";
import { useSettingsStore } from "../../settings/model/settings-store";
import type { Thread } from "../../session/model/types";
import { useWorkspaceStore } from "../../ui-layout/model/ui-layout-store";

type TabsState = {
  tabsByWorktree: Record<string, Tab[]>;
  groupsByWorktree: Record<string, WorkspaceLayout["groups"]>;
  layoutByWorktree: Record<string, WorkspaceLayout["root"]>;
  activeGroupIdByWorktree: Record<string, string>;
  closed: Record<string, Tab[]>;
};
const closedKey = "soviff.closedWorkspaceTabs";
export function closedSessionToastId(threadId: string) {
  return "closed-session:" + threadId;
}

function dismissClosedSessionToast(threadId: string) {
  const ui = useWorkspaceStore.getState();
  const id = closedSessionToastId(threadId);
  if (ui.undoToasts.some((item) => item.id === id)) ui.dismissUndoToast(id);
}
function readClosed(): Record<string, Tab[]> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(closedKey) || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).flatMap(([id, tabs]) =>
        Array.isArray(tabs)
          ? [[id, tabs.filter((tab): tab is Tab => !!tab && typeof tab === "object" && typeof tab.id === "string" && typeof tab.groupId === "string" && typeof tab.entityId === "string" && typeof tab.contentType === "string").slice(-30)]]
          : [],
      ),
    );
  } catch {
    return {};
  }
}
function persistClosed(closed: Record<string, Tab[]>) {
  try {
    localStorage.setItem(closedKey, JSON.stringify(closed));
  } catch {}
}
export const useTabsStore = create<TabsState>(() => ({
  tabsByWorktree: {},
  groupsByWorktree: {},
  layoutByWorktree: {},
  activeGroupIdByWorktree: {},
  closed: typeof window === "undefined" ? {} : readClosed(),
}));
function selectLayout(
  state: TabsState,
  id: string,
): WorkspaceLayout | undefined {
  const root = state.layoutByWorktree[id];
  if (!root) return;
  return {
    root,
    groups: state.groupsByWorktree[id],
    tabs: state.tabsByWorktree[id],
    activeGroupId: state.activeGroupIdByWorktree[id],
  };
}
export function currentLayout(id: string) {
  return selectLayout(useTabsStore.getState(), id);
}
export function chatLayoutWorkspace(owner: string, threadId: string) {
  const { tabsByWorktree } = useTabsStore.getState();
  const matches = (tab: Tab) => tab.contentType === "agent-session" && tab.entityId === threadId;
  if (tabsByWorktree[owner]?.some(matches)) return owner;
  for (const [ws, tabs] of Object.entries(tabsByWorktree)) {
    if (tabs.some((tab) => tab.location?.linkedWorkspaceId === owner && matches(tab))) return ws;
  }
  return owner;
}
export function useLayout(id: string) {
  return useTabsStore(useShallow((s) => selectLayout(s, id)));
}
function layoutFields(s: TabsState, id: string, l: WorkspaceLayout) {
  return {
    tabsByWorktree: { ...s.tabsByWorktree, [id]: l.tabs },
    groupsByWorktree: { ...s.groupsByWorktree, [id]: l.groups },
    layoutByWorktree: { ...s.layoutByWorktree, [id]: l.root },
    activeGroupIdByWorktree: {
      ...s.activeGroupIdByWorktree,
      [id]: l.activeGroupId,
    },
  };
}
const loading = new Map<string, Promise<void>>();
const pending = new Map<string, WorkspaceLayout>();
const savedTabIds = new Map<string, Set<string>>();
const writing = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
function schedule(id: string, delay = 500) {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => void flush(id), delay),
  );
}
async function flush(id: string, keepalive = false) {
  clearTimeout(timers.get(id));
  const layout = pending.get(id);
  if (!layout || writing.has(id)) return;
  writing.add(id);
  let success = false;
  try {
    const knownTabIds = new Set(savedTabIds.get(id));
    for (const tab of layout.tabs) knownTabIds.add(tab.id);
    const response = await fetch("/api/workspace/layout/set", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId: id, layout, knownTabIds: [...knownTabIds] }),
      keepalive,
    });
    if (response.status === 409) {
      await refreshLayouts([id]);
      success = true;
      return;
    }
    if (!response.ok) {
      const text = await response.text();
      if (response.status === 404 || /no rows|not found|unknown workspace/i.test(text)) {
        pending.delete(id);
        savedTabIds.delete(id);
        localStorage.removeItem(recoveryKey(id));
        return;
      }
      throw Error(text);
    }
    if (pending.get(id) === layout) {
      pending.delete(id);
      savedTabIds.delete(id);
      localStorage.removeItem(recoveryKey(id));
    } else if (pending.has(id)) {
      savedTabIds.set(id, new Set(layout.tabs.map((tab) => tab.id)));
    }
    success = true;
  } catch (e) {
    useWorkspaceStore
      .getState()
      .setToast(msg("Could not save tab layout: ") + String(e));
  } finally {
    writing.delete(id);
    if (pending.has(id)) schedule(id, success ? 0 : 2000);
  }
}
const recoveryPrefix = "soviff.pendingWorkspaceLayout.";
const recoveryKey = (id: string) => recoveryPrefix + id;
function flushAll() {
  for (const [id, layout] of pending) {
    try {
      localStorage.setItem(recoveryKey(id), JSON.stringify({ ...layout, knownTabIds: [...(savedTabIds.get(id) ?? [])] }));
    } catch {}
    void flush(id, true);
  }
}
async function readLayout(id: string) {
  const key = recoveryKey(id);
  const stored = localStorage.getItem(key);
  if (stored) {
    let layout: (WorkspaceLayout & { knownTabIds?: string[] }) | undefined;
    try {
      layout = JSON.parse(stored);
    } catch {
      localStorage.removeItem(key);
    }
    if (layout && typeof layout === "object") {
      if (Array.isArray(layout.knownTabIds) && Array.isArray(layout.tabs) && Array.isArray(layout.groups)) {
        const remote = await api<WorkspaceLayout | null>("workspace/layout/get", { workspaceId: id });
        if (remote) layout = appendRemoteTabs(layout, remote, new Set(layout.knownTabIds));
      }
      const recovered = await api<WorkspaceLayout>("workspace/layout/set", {
        workspaceId: id,
        layout,
      });
      if (localStorage.getItem(key) === stored) localStorage.removeItem(key);
      return recovered;
    }
  }
  return api<WorkspaceLayout | null>("workspace/layout/get", {
    workspaceId: id,
  });
}
let preload: Promise<Set<string> | undefined> | undefined;
export function preloadTabs() {
  return (preload ??= api<Record<string, Tab[]>>("workspace/tabs/list")
    .then((stored) => {
      const recoveries = new Set(
        Object.keys(localStorage).filter((key) => key.startsWith(recoveryPrefix)).map((key) => key.slice(recoveryPrefix.length)),
      );
      const tabs: Record<string, Tab[]> = {};
      for (const [id, entries] of Object.entries(stored)) {
        if (Array.isArray(entries) && !recoveries.has(id)) {
          tabs[id] = entries.filter((entry) => entry && typeof entry.entityId === "string");
        }
      }
      useTabsStore.setState((s) => ({ tabsByWorktree: { ...tabs, ...s.tabsByWorktree } }));
      return recoveries;
    })
    .catch(() => {
      preload = undefined;
      return undefined;
    }));
}

export async function preloadSidebarTabs(ids: string[]) {
  const recoveries = await preloadTabs();
  if (recoveries?.size === 0) return;
  for (const id of ids) {
    if (!recoveries || recoveries.has(id)) await loadLayout(id).catch(() => undefined);
  }
}

function appendRemoteTabs(layout: WorkspaceLayout, remote: WorkspaceLayout, saved: Set<string>) {
  let next = layout;
  const existing = new Set(layout.tabs.map((tab) => tab.id));
  for (const tab of remote.tabs) {
    if (existing.has(tab.id) || saved.has(tab.id)) continue;
    next = transition(next, {
      type: "open",
      tab: { ...tab, groupId: next.groups.some((group) => group.id === tab.groupId) ? tab.groupId : next.activeGroupId },
      background: true,
    });
    existing.add(tab.id);
  }
  return next;
}

export async function refreshLayouts(ids: string[]) {
  if (!ids.length) return;
  await Promise.all(ids.map((id) => loading.get(id)));
  const stateAtStart = useTabsStore.getState();
  const loaded = new Map(ids.flatMap((id) => {
    const layout = selectLayout(stateAtStart, id);
    if (!layout) return [];
    const saved = savedTabIds.get(id) ?? new Set(layout.tabs.map((tab) => tab.id));
    return [[id, { layout, saved, dirty: pending.has(id) }] as const];
  }));
  const unloaded = ids.filter((id) => !loaded.has(id));
  const [storedTabs, ...remoteLayouts] = await Promise.all([
    api<Record<string, Tab[]>>("workspace/tabs/list"),
    ...[...loaded.keys()].map((id) =>
      api<WorkspaceLayout | null>("workspace/layout/get", { workspaceId: id }),
    ),
  ]);
  useTabsStore.setState((state) => {
    const tabsByWorktree = { ...state.tabsByWorktree };
    for (const id of unloaded) {
      if (!state.layoutByWorktree[id] && !loading.has(id)) {
        const tabs = storedTabs[id];
        tabsByWorktree[id] = Array.isArray(tabs)
          ? tabs.filter((tab) => tab && typeof tab.entityId === "string")
          : [];
      }
    }
    return { tabsByWorktree };
  });
  for (const [index, [id, { layout: initial, saved, dirty }]] of [...loaded].entries()) {
    const remote = remoteLayouts[index];
    const normalized = remote ? restoreTerminalLabels(remote) : emptyLayout(id);
    const current = currentLayout(id);
    if (!current) continue;
    const unchanged =
      !dirty &&
      current.root === initial.root &&
      current.groups === initial.groups &&
      current.tabs === initial.tabs &&
      current.activeGroupId === initial.activeGroupId &&
      !pending.has(id) &&
      !writing.has(id);
    const next = unchanged ? normalized : appendRemoteTabs(current, normalized, saved);
    if (next === current) continue;
    const store = useTabsStore.getState();
    useTabsStore.setState(layoutFields(store, id, next));
    if (!unchanged) {
      savedTabIds.set(id, new Set(normalized.tabs.map((tab) => tab.id)));
      pending.set(id, next);
      schedule(id);
    }
  }
}

function closeRemovedTabs(matches: (tab: Tab) => boolean) {
  const { tabsByWorktree } = useTabsStore.getState();
  for (const [ws, tabs] of Object.entries(tabsByWorktree)) {
    const ids = tabs.filter(matches).map((tab) => tab.id);
    if (!ids.length) continue;
    if (currentLayout(ws)) apply(ws, { type: "close", ids });
    else useTabsStore.setState((state) => ({
      tabsByWorktree: { ...state.tabsByWorktree, [ws]: tabs.filter((tab) => !matches(tab)) },
    }));
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("orchestration.worker.closed", (event) => {
    const thread = (event as CustomEvent<{ threadId: string }>).detail.threadId;
    closeRemovedTabs((tab) => tab.contentType === "agent-session" && tab.entityId === thread);
  });
  window.addEventListener("pty.cleared", () => closeRemovedTabs((tab) => tab.contentType === "terminal"));
  window.addEventListener("pagehide", flushAll);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushAll();
  });
}
export function loadLayout(id: string) {
  if (currentLayout(id)) return Promise.resolve();
  const current = loading.get(id);
  if (current) return current;
  const request = readLayout(id)
    .then((layout) => {
      useTabsStore.setState((s) =>
        layoutFields(s, id, layout ? restoreTerminalLabels(layout) : emptyLayout(id)),
      );
    })
    .finally(() => loading.delete(id));
  loading.set(id, request);
  return request;
}
export function apply(id: string, action: Action) {
  const s = useTabsStore.getState(),
    old = selectLayout(s, id);
  if (!old) return;
  const layout = transition(old, action);
  if (layout === old) return;
  let closed = s.closed;
  if (action.type === "close") {
    const ids = new Set(action.ids);
    const recent = (closed[id] ?? []).filter((t) => !ids.has(t.id));
    if (!action.forget) {
      const positions = new Map<string, number>();
      for (const group of old.groups) {
        group.tabOrder.forEach((key, index) => {
          if (ids.has(key)) positions.set(key, index);
        });
      }
      for (const tab of old.tabs) {
        if (ids.has(tab.id)) recent.push({ ...tab, sortOrder: positions.get(tab.id) ?? tab.sortOrder });
      }
    }
    closed = { ...closed, [id]: recent.slice(-30) };
  }
  if (closed !== s.closed) persistClosed(closed);
  useTabsStore.setState({
    ...layoutFields(s, id, layout),
    closed,
  });
  if (!pending.has(id)) savedTabIds.set(id, new Set(old.tabs.map((tab) => tab.id)));
  pending.set(id, layout);
  schedule(id);
  if (action.type === "open" && action.tab.contentType === "agent-session")
    dismissClosedSessionToast(action.tab.entityId);
}
export function reopen(id: string) {
  const s = useTabsStore.getState(),
    recent = s.closed[id] ?? [],
    t = recent.at(-1),
    layout = selectLayout(s, id);
  if (!t || !layout) return;
  const closed = { ...s.closed, [id]: recent.slice(0, -1) };
  persistClosed(closed);
  useTabsStore.setState({ closed });
  const sameGroup = layout.groups.some((g) => g.id === t.groupId);
  apply(id, {
    type: "open",
    restorePosition: sameGroup && t.contentType === "agent-session",
    tab: {
      ...t,
      groupId: sameGroup ? t.groupId : layout.activeGroupId,
    },
  });
  return t.id;
}
export function takeClosedTab(worktreeId: string, contentType: Tab["contentType"], entityId: string) {
  const s = useTabsStore.getState();
  const recent = s.closed[worktreeId] ?? [];
  let index = -1;
  for (let i = recent.length - 1; i >= 0; i--) {
    if (recent[i].contentType === contentType && recent[i].entityId === entityId) {
      index = i;
      break;
    }
  }
  if (index < 0) return undefined;
  const tab = recent[index];
  const closed = { ...s.closed, [worktreeId]: recent.filter((_,position) => position !== index) };
  persistClosed(closed);
  useTabsStore.setState({ closed });
  if (contentType === "agent-session") dismissClosedSessionToast(entityId);
  return tab;
}
export function pruneWorkspaceLayout(id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  pending.delete(id);
  savedTabIds.delete(id);
  loading.delete(id);
  try {
    localStorage.removeItem(recoveryKey(id));
  } catch {}
  useTabsStore.setState((s) => {
    const tabsByWorktree = { ...s.tabsByWorktree };
    const groupsByWorktree = { ...s.groupsByWorktree };
    const layoutByWorktree = { ...s.layoutByWorktree };
    const activeGroupIdByWorktree = { ...s.activeGroupIdByWorktree };
    const closed = { ...s.closed };
    delete tabsByWorktree[id];
    delete groupsByWorktree[id];
    delete layoutByWorktree[id];
    delete activeGroupIdByWorktree[id];
    if (id in closed) {
      delete closed[id];
      persistClosed(closed);
    }
    return {
      tabsByWorktree,
      groupsByWorktree,
      layoutByWorktree,
      activeGroupIdByWorktree,
      closed,
    };
  });
}
export function tabPreferences() {
  const prefs = useSettingsStore.getState().settings;
  return {
    reusePreview: prefs.editorPreviewTabsEnabled,
    order: prefs.ctrlTabOrderMode,
    confirmTerminal: prefs.askBeforeClosingRunningTerminals,
    confirmPinned: prefs.confirmClosePinnedTab,
  };
}
export function makeChatTab(host: string, group: string, thread: Pick<Thread, "id" | "title" | "workspaceId">) {
  const tab = makeTab(host, group, "agent-session", thread.id, thread.title);
  if (thread.workspaceId && thread.workspaceId !== host)
    tab.location = { linkedWorkspaceId: thread.workspaceId };
  return tab;
}
export function makeTab(
  worktreeId: string,
  groupId: string,
  contentType: Tab["contentType"],
  entityId: string,
  label: string,
): Tab {
  return {
    worktreeId,
    groupId,
    contentType,
    entityId,
    label,
    id:
      contentType === "agent-session"
        ? "chat:" + entityId
        : crypto.randomUUID(),
    createdAt: Date.now(),
    sortOrder: 0,
    customLabel: null,
    color: null,
  };
}
