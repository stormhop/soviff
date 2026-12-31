export type TabGroupSplitDirection = "horizontal" | "vertical";
export type TabGroupLayoutNode =
  | { type: "leaf"; groupId: string }
  | {
      type: "split";
      direction: TabGroupSplitDirection;
      first: TabGroupLayoutNode;
      second: TabGroupLayoutNode;
      ratio?: number;
    };
export type TabContentType =
  | "agent-session"
  | "terminal"
  | "editor"
  | "diff"
  | "git-graph"
  | "task-overview"
  | "check-details";
export type Tab = {
  id: string;
  entityId: string;
  groupId: string;
  worktreeId: string;
  contentType: TabContentType;
  label: string;
  generatedLabel?: string | null;
  customLabel: string | null;
  color: string | null;
  sortOrder: number;
  createdAt: number;
  isPreview?: boolean;
  location?: {
    linkedWorkspaceId?: string;
    diffPath?: string;
    line?: number;
    cwd?: string;
    markdownPreview?: boolean;
    linkedFile?: {threadId: string; id?: string; text: string};
  };
  isPinned?: boolean;
  agentSessionAgent?: string;
  lastFocusedAt?: number;
};
export type TabGroup = {
  id: string;
  worktreeId: string;
  activeTabId: string | null;
  tabOrder: string[];
  recentTabIds?: string[];
};
export type WorkspaceLayout = {
  root: TabGroupLayoutNode;
  groups: TabGroup[];
  tabs: Tab[];
  activeGroupId: string;
};
export function emptyLayout(worktreeId: string, id = "main"): WorkspaceLayout {
  return {
    root: { type: "leaf", groupId: id },
    groups: [{ id, worktreeId, activeTabId: null, tabOrder: [] }],
    tabs: [],
    activeGroupId: id,
  };
}

export function chatForSelection(layout: WorkspaceLayout | undefined, groupId = layout?.activeGroupId, threadId?: string) {
  if (!layout) return;
  const chats = layout.tabs.filter((tab) => tab.contentType === "agent-session");
  if (threadId !== undefined)
    return chats.find((tab) => tab.entityId === threadId && tab.groupId === groupId);
  const group = layout.groups.find((item) => item.id === groupId);
  const local = new Map(chats.filter((tab) => tab.groupId === groupId).map((tab) => [tab.id, tab]));
  if (group?.activeTabId && local.has(group.activeTabId)) return local.get(group.activeTabId);
  const recent = group?.recentTabIds ?? [];
  for (let i = recent.length - 1; i >= 0; i--) {
    const tab = local.get(recent[i]);
    if (tab) return tab;
  }
  chats.sort((a, b) => (b.lastFocusedAt ?? b.createdAt) - (a.lastFocusedAt ?? a.createdAt));
  return chats.find((tab) => layout.groups.some((item) => item.activeTabId === tab.id)) ?? chats[0];
}

const shellNames = new Set("sh bash zsh fish cmd powershell pwsh nu ksh mksh dash ash tcsh csh elvish xonsh".split(" "));

function terminalProcessLabel(title: string | null | undefined) {
  const name = title?.trim().toLowerCase().replace(/^["']|["']$/g, "")
    .split(/[\\/]/).pop()?.replace(/^-|\.(?:exe|cmd|bat|ps1)$/g, "");
  return name && shellNames.has(name) ? null : title;
}

function nextTerminalLabel(used: Set<string>) {
  let ordinal = 1;
  while (used.has(`Terminal ${ordinal}`)) ordinal++;
  return `Terminal ${ordinal}`;
}

export function restoreTerminalLabels(layout: WorkspaceLayout) {
  const terminals = layout.tabs.filter(tab => tab.contentType === "terminal");
  const used = new Set(terminals.map(tab => tab.label));
  for (const tab of terminals) {
    if (tab.label === "Terminal") {
      tab.label = nextTerminalLabel(used);
      used.add(tab.label);
    }
    tab.generatedLabel = terminalProcessLabel(tab.generatedLabel);
  }
  return layout;
}

type Direction = TabGroupSplitDirection;
export type Action =
  | { type: "open"; tab: Tab; background?: boolean; restorePosition?: boolean }
  | { type: "focus"; group: string; id?: string; time?: number }
  | {
      type: "patch";
      id: string;
      patch: Partial<
        Pick<
          Tab,
          | "generatedLabel"
          | "entityId"
          | "label"
          | "color"
          | "customLabel"
          | "isPreview"
          | "isPinned"
          | "location"
        >
      >;
    }
  | { type: "close"; ids: string[]; forget?: boolean }
  | {
      type: "split";
      group: string;
      direction: Direction;
      newGroup: string;
      insertBefore?: boolean;
      id?: string;
    }
  | { type: "move"; id: string; group: string; before?: string }
  | { type: "collapse"; group: string }
  | { type: "resize"; path: string; ratio: number };

function replaceLeaf(
  node: TabGroupLayoutNode,
  id: string,
  replace: TabGroupLayoutNode | null,
): TabGroupLayoutNode | null {
  if (node.type === "leaf") return node.groupId === id ? replace : node;
  const first = replaceLeaf(node.first, id, replace),
    second = replaceLeaf(node.second, id, replace);
  return first && second ? { ...node, first, second } : first || second;
}
export function clampSplitRatio(ratio: number) {
  return Math.min(0.85, Math.max(0.15, ratio));
}

export function transition(
  previous: WorkspaceLayout,
  action: Action,
): WorkspaceLayout {
  if (action.type === "resize") {
    const ratio = clampSplitRatio(action.ratio);
    function resized(
      node: TabGroupLayoutNode,
      path: string,
    ): TabGroupLayoutNode {
      if (node.type !== "split") return node;
      if (!path) return { ...node, ratio };
      const key = path[0] === "0" ? "first" : "second";
      return { ...node, [key]: resized(node[key], path.slice(1)) };
    }
    return { ...previous, root: resized(previous.root, action.path) };
  }
  if (action.type === "focus") {
    const group = previous.groups.find((g) => g.id === action.group);
    if (!group) return previous;
    const id = action.id && group.tabOrder.includes(action.id) ? action.id : undefined;
    const updateGroup = id && (group.activeTabId !== id || group.recentTabIds?.at(-1) !== id);
    if (!updateGroup && previous.activeGroupId === group.id && !action.time) return previous;
    const groups = updateGroup
      ? previous.groups.map((g) => g === group
          ? { ...g, activeTabId: id, recentTabIds: [...(g.recentTabIds ?? []).filter((k) => k !== id), id] }
          : g)
      : previous.groups;
    const tabs = id && action.time
      ? previous.tabs.map((t) => t.id === id ? { ...t, lastFocusedAt: action.time } : t)
      : previous.tabs;
    return { ...previous, activeGroupId: group.id, groups, tabs };
  }
  const state = structuredClone(previous);
  const group = (id: string) => state.groups.find((g) => g.id === id);
  const index = new Map(state.tabs.map((tab) => [tab.id, tab]));
  const tab = (id: string) => index.get(id);
  function focus(g: TabGroup, id?: string) {
    state.activeGroupId = g.id;
    if (!id || !g.tabOrder.includes(id)) return;
    g.activeTabId = id;
    g.recentTabIds = [...(g.recentTabIds ?? []).filter((k) => k !== id), id];
  }
  function collapse(g: TabGroup) {
    if (g.tabOrder.length || state.groups.length === 1) return;
    state.root = replaceLeaf(state.root, g.id, null)!;
    state.groups = state.groups.filter((item) => item !== g);
    if (state.activeGroupId === g.id) state.activeGroupId = state.groups[0].id;
  }
  function detach(t: Tab) {
    const g = group(t.groupId)!;
    const index = g.tabOrder.indexOf(t.id);
    g.tabOrder = g.tabOrder.filter((id) => id !== t.id);
    g.recentTabIds = g.recentTabIds?.filter((id) => id !== t.id);
    if (g.activeTabId === t.id)
      g.activeTabId =
        g.recentTabIds?.at(-1) ??
        g.tabOrder[index] ??
        g.tabOrder.at(-1) ??
        null;
    return g;
  }
  function move(t: Tab, g: TabGroup, before?: string, keepSource = false) {
    if (t.id === before) return;
    const old = detach(t);
    t.groupId = g.id;
    const index = before ? g.tabOrder.indexOf(before) : -1;
    g.tabOrder.splice(index < 0 ? g.tabOrder.length : index, 0, t.id);
    focus(g, t.id);
    if (old !== g && !keepSource) collapse(old);
  }
  switch (action.type) {
    case "open": {
      const t = { ...action.tab },
        g = group(t.groupId);
      if (!g) return previous;
      const existing = tab(t.id);
      if (existing) {
        if (!action.background) focus(group(existing.groupId)!, existing.id);
        break;
      }
      const preview =
        t.isPreview &&
        state.tabs.find((x) => x.isPreview && x.groupId === g.id);
      if (preview) {
        detach(preview);
        state.tabs = state.tabs.filter((x) => x.id !== preview.id);
      }
      if (t.contentType === "terminal") {
        const used = new Set(state.tabs.filter(tab => tab.contentType === "terminal").map(tab => tab.label));
        if (t.label === "Terminal" || (/^Terminal \d+$/.test(t.label) && used.has(t.label))) {
          t.label = nextTerminalLabel(used);
        }
        t.generatedLabel = terminalProcessLabel(t.generatedLabel);
      }
      index.set(t.id, t);
      state.tabs.push(t);
      if (action.restorePosition && Number.isInteger(t.sortOrder) && t.sortOrder >= 0)
        g.tabOrder.splice(t.sortOrder, 0, t.id);
      else g.tabOrder.push(t.id);
      if (!action.background || !g.activeTabId) focus(g, t.id);
      break;
    }
    case "patch": {
      const t = tab(action.id);
      if (!t) return previous;
      Object.assign(t, action.patch);
      if (t.contentType === "terminal" && "generatedLabel" in action.patch)
        t.generatedLabel = terminalProcessLabel(t.generatedLabel);
      if (t.isPinned) t.isPreview = false;
      break;
    }
    case "close":
      for (const id of action.ids) {
        const t = tab(id);
        if (t) {
          index.delete(id);
          const g = detach(t);
          state.tabs = state.tabs.filter((x) => x !== t);
          collapse(g);
        }
      }
      break;
    case "collapse": {
      const g = group(action.group);
      if (!g || state.groups.length === 1) return previous;
      const target = state.groups.find((x) => x !== g)!;
      for (const id of [...g.tabOrder]) move(tab(id)!, target);
      collapse(g);
      break;
    }
    case "split": {
      const g = group(action.group);
      if (!g) return previous;
      const t = action.id && tab(action.id);
      if (state.groups.length >= 6) {
        if (t) move(t, g);
        break;
      }
      const next = emptyLayout(g.worktreeId, action.newGroup);
      const existing: TabGroupLayoutNode = { type: "leaf", groupId: g.id };
      state.root = replaceLeaf(state.root, g.id, {
        type: "split",
        direction: action.direction,
        first: action.insertBefore ? next.root : existing,
        second: action.insertBefore ? existing : next.root,
        ratio: 0.5,
      })!;
      state.groups.push(next.groups[0]);
      focus(next.groups[0]);
      if (t)
        move(
          t,
          next.groups[0],
          undefined,
          t.groupId === group(action.group)?.id,
        );
      break;
    }
    case "move": {
      const t = tab(action.id),
        g = group(action.group);
      if (!t || !g) return previous;
      move(t, g, action.before);
      break;
    }
  }
  for (const g of state.groups) {
    g.tabOrder.sort(
      (a, b) => Number(!!tab(b)?.isPinned) - Number(!!tab(a)?.isPinned),
    );
    g.tabOrder.forEach((id, position) => {
      const entry = tab(id);
      if (entry) entry.sortOrder = position;
    });
  }
  return state;
}
