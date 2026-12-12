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
import { useWorkspaceStore } from "../../ui-layout/model/ui-layout-store";

type TabsState = {
  tabsByWorktree: Record<string, Tab[]>;
  groupsByWorktree: Record<string, WorkspaceLayout["groups"]>;
  layoutByWorktree: Record<string, WorkspaceLayout["root"]>;
  activeGroupIdByWorktree: Record<string, string>;
  closed: Record<string, Tab[]>;
};
const closedKey = "soviff.closedWorkspaceTabs";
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
    const response = await fetch("/api/workspace/layout/set", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId: id, layout }),
      keepalive,
    });
    if (!response.ok) {
      const text = await response.text();
      if (response.status === 404 || /no rows|not found|unknown workspace/i.test(text)) {
        pending.delete(id);
        localStorage.removeItem(recoveryKey(id));
        return;
      }
      throw Error(text);
    }
    if (pending.get(id) === layout) {
      pending.delete(id);
      localStorage.removeItem(recoveryKey(id));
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
const recoveryKey = (id: string) => "soviff.pendingWorkspaceLayout." + id;
function flushAll() {
  for (const [id, layout] of pending) {
    try {
      localStorage.setItem(recoveryKey(id), JSON.stringify(layout));
    } catch {}
    void flush(id, true);
  }
}
async function readLayout(id: string) {
  const key = recoveryKey(id);
  const stored = localStorage.getItem(key);
  if (stored) {
    let layout: unknown;
    try {
      layout = JSON.parse(stored);
    } catch {
      localStorage.removeItem(key);
    }
    if (layout && typeof layout === "object") {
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
if (typeof window !== "undefined") {
  window.addEventListener("orchestration.worker.closed", (event) => {
    const thread = (event as CustomEvent<{threadId:string}>).detail.threadId;
    for (const [ws,tabs] of Object.entries(useTabsStore.getState().tabsByWorktree)) {
      const ids=tabs.filter(tab=>tab.contentType==="agent-session" && tab.entityId===thread).map(tab=>tab.id);
      if(ids.length) apply(ws,{type:"close",ids});
    }
  });
  window.addEventListener("pty.cleared",()=>{const {tabsByWorktree}=useTabsStore.getState();for(const [id,tabs] of Object.entries(tabsByWorktree)){const ids=tabs.filter(t=>t.contentType==="terminal").map(t=>t.id);if(ids.length)apply(id,{type:"close",ids})}});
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
  if (action.type === "close" && action.forget)
    closed = { ...closed, [id]: (closed[id] ?? []).filter(t => !action.ids.includes(t.id)) };
  else if (action.type === "close")
    closed = {
      ...closed,
      [id]: [
        ...(closed[id] ?? []),
        ...old.tabs.filter((t) => action.ids.includes(t.id)),
      ].slice(-30),
    };
  if (closed !== s.closed) persistClosed(closed);
  useTabsStore.setState({
    ...layoutFields(s, id, layout),
    closed,
  });
  pending.set(id, layout);
  schedule(id);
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
  apply(id, {
    type: "open",
    tab: {
      ...t,
      groupId: layout.groups.some((g) => g.id === t.groupId)
        ? t.groupId
        : layout.activeGroupId,
    },
  });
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
  return tab;
}
export function pruneWorkspaceLayout(id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  pending.delete(id);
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
