import { create } from "zustand";
import { sections,type SettingsTab } from "../../pages/settings/ui/settings-navigation";

export const taskSources = ["Jira", "GitLab", "GitHub"] as const;
export type TaskSource = typeof taskSources[number];
export function isTaskSource(value: unknown): value is TaskSource {
  return taskSources.some((source) => source === value);
}

export type Route =
  | { screen: "inbox" }
  | { screen: "projectless"; threadId?: string }
  | { screen: "tasks"; source?: TaskSource; issues?: boolean }
  | { screen: "issue"; source: Exclude<TaskSource, "Jira">; repo: string; number: number; spaceId: string; projectId?: string }
  | { screen: "welcome"; homeWorkspaceId?: string }
  | { screen: "workspaces"; threadId?: string; workspaceId?: string; tabId?: string }
  | { screen: "review"; mode?: string; repo?: string; base?: string; head?: string; path?: string; sourceRepo?: string }
  | { screen: "settings"; settingsSection: SettingsTab; target?: string; providerId?: string };

export const tasksWindow =
  typeof window !== "undefined" && new URLSearchParams(window.location?.search).get("popout") === "tasks";

const SETTINGS_TABS = new Set<SettingsTab>([
  ...sections.map(([,id])=>id),
  "agents", "shortcuts", "developer-permissions", "integrations", "workspace-cleanup", "mcp-servers",
  "general",
  "accounts","appearance","terminal","quick-commands",
  "notifications",
  "teams",
  "keyboard",
  "providers",
  "harness",
  "permissions",
  "instructions",
  "git",
]);

function normalizeSettingsTab(raw: string | undefined): SettingsTab {
  if (raw && (raw.startsWith("repo-") || raw.startsWith("space-") || SETTINGS_TABS.has(raw as SettingsTab))) {
    return raw as SettingsTab;
  }
  return "general";
}

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#\/?/, "");
  if (!cleaned) return { screen: "workspaces" };
  if (cleaned.includes("=") && !cleaned.includes("?")) {
    const params = new URLSearchParams(cleaned);
    const screen = params.get("screen");
    if (screen === "settings") {
      const providerId = params.get("provider");
      const target = params.get("target");
      return { screen, ...(target && {target}), settingsSection: normalizeSettingsTab(params.get("sec") ?? undefined), ...(providerId && { providerId }) };
    }
    if (screen === "inbox") return { screen };
    if (screen === "projectless") {
      const threadId = params.get("thread");
      return { screen, ...(threadId && { threadId }) };
    }
    if (screen === "tasks") {
      const source = params.get("source");
      if (!isTaskSource(source)) return { screen };
      return source !== "Jira" && params.get("view") === "issues"
        ? { screen, source, issues: true }
        : { screen, source };
    }
    if (screen === "issue") {
      const source = params.get("source");
      const repo = params.get("repo");
      const number = Number(params.get("number"));
      const spaceId = params.get("space");
      const projectId = params.get("project");
      if ((source !== "GitHub" && source !== "GitLab") || !repo || !spaceId || !Number.isSafeInteger(number) || number < 1)
        return { screen: "tasks" };
      return { screen, source, repo, number, spaceId, ...(projectId && { projectId }) };
    }
    if (screen === "skills") return { screen: "settings", settingsSection: "skills" };
    const workspaceId = params.get("ws");
    const tabId = params.get("tab");
    const threadId = params.get("thread");
    return { screen: "workspaces", ...(workspaceId && { workspaceId }), ...(tabId && { tabId }), ...(threadId && { threadId }) };
  }
  const [pathPart, queryPart] = cleaned.split("?");
  const segments = pathPart.split("/").filter(Boolean);
  const head = segments[0];
  const params = new URLSearchParams(queryPart || "");

  if (head === "welcome") {
    const homeWorkspaceId = params.get("ws");
    return { screen: "welcome", ...(homeWorkspaceId && { homeWorkspaceId }) };
  }
  if (head === "review") {
    return { screen: "review", ...Object.fromEntries(["mode","repo","base","head","path","sourceRepo"].filter(k => params.has(k)).map(k => [k, params.get(k)!])) };
  }
  if (head === "settings") {
    const tab = normalizeSettingsTab(segments[1]);
    const providerId = params.get("provider") || undefined;
    return providerId ? { screen: "settings", settingsSection: tab, providerId } : { screen: "settings", settingsSection: tab };
  }
  if (head === "agent") {
    try {
      const threadId = segments[1] ? decodeURIComponent(segments[1]) : undefined;
      return threadId ? { screen: "workspaces", threadId } : { screen: "workspaces" };
    } catch {
      return { screen: "workspaces" };
    }
  }
  return { screen: "workspaces" };
}

export function formatHash(route: Route): string {
  if (route.screen === "welcome") return route.homeWorkspaceId ? "#/welcome?" + new URLSearchParams({ ws: route.homeWorkspaceId }) : "#/welcome";
  if (route.screen === "review") {
    const params = new URLSearchParams();
    for (const key of ["mode","repo","base","head","path","sourceRepo"] as const) {
      if (route[key]) params.set(key, route[key]!);
    }
    return "#/review" + (params.size ? "?" + params.toString() : "");
  }
  if (route.screen === "settings") {
    const params = new URLSearchParams({ screen: "settings", sec: route.settingsSection });
    if (route.target) params.set("target", route.target);
    if (route.providerId) params.set("provider", route.providerId);
    return "#" + params;
  }
  const params = new URLSearchParams({ screen: route.screen });
  if (route.screen === "tasks" && route.source) {
    params.set("source", route.source);
    if (route.source !== "Jira" && route.issues) params.set("view", "issues");
  }
  if (route.screen === "issue") {
    params.set("source", route.source);
    params.set("repo", route.repo);
    params.set("number", String(route.number));
    params.set("space", route.spaceId);
    if (route.projectId) params.set("project", route.projectId);
  }
  if ("workspaceId" in route && route.workspaceId) params.set("ws", route.workspaceId);
  if (route.screen === "projectless" && route.threadId) params.set("thread", route.threadId);
  if (route.screen === "workspaces") {
    if (route.tabId) params.set("tab", route.tabId);
    if (route.threadId) params.set("thread", route.threadId);
  }
  return "#" + params;
}

export function routedThreadId(route: Route) {
  if (route.screen !== "workspaces") return undefined;
  return route.threadId || (route.tabId?.startsWith("chat:") ? route.tabId.slice(5) : undefined);
}

const startupRouteKey = "soviff.startupRoute";

function startupHash(route: Route): string {
  if (route.screen === "workspaces" || route.screen === "review") {
    return formatHash({ screen: "workspaces" });
  }
  return formatHash(route);
}

function rememberStartupHash(hash: string) {
  if (typeof window === "undefined" || new URLSearchParams(window.location.search).has("popout")) return;
  try {
    localStorage.setItem(startupRouteKey, hash);
  } catch {}
}

function readWindowHash(restore = false): Route {
  if (typeof window === "undefined") return { screen: "workspaces" };
  const explicitHash = window.location.hash;
  let hash = explicitHash;
  if (restore && !hash && !new URLSearchParams(window.location.search).has("popout")) {
    try {
      const saved = localStorage.getItem(startupRouteKey);
      if (saved && parseHash(saved).screen !== "workspaces") hash = saved;
    } catch {}
  }
  const route = parseHash(hash);
  if (hash && !(route.screen === "workspaces" && route.threadId) && explicitHash !== formatHash(route))
    window.history.replaceState(window.history.state, "", formatHash(route));
  if (restore && explicitHash) rememberStartupHash(startupHash(route));
  return route;
}

const historyKey = "soviffHistoryIndex";

function historyIndex() {
  return typeof window === "undefined" ? 0 : Number(window.history.state?.[historyKey]) || 0;
}

function readHistoryEnd() {
  if (typeof window === "undefined" || window.history.state?.[historyKey] == null) return 0;
  try {
    return Math.max(historyIndex(), Number(sessionStorage.getItem(historyKey)) || 0);
  } catch {
    return historyIndex();
  }
}

let pendingHistory: ReturnType<typeof setTimeout> | undefined;

function writeHistory(hash: string, replace: boolean, attempt = 0): number | undefined {
  clearTimeout(pendingHistory);
  if (typeof window === "undefined" || window.location.hash === hash) return;
  const index = historyIndex();
  try {
    if (replace) {
      window.history.replaceState({ ...window.history.state, [historyKey]: index }, "", hash);
      return;
    }
    if (window.history.state?.[historyKey] == null)
      window.history.replaceState({ ...window.history.state, [historyKey]: index }, "");
    window.history.pushState({ [historyKey]: index + 1 }, "", hash);
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== "SecurityError") throw error;
    if (attempt < 10) {
      pendingHistory = setTimeout(() => {
        const saved = writeHistory(hash, replace, attempt + 1);
        if (saved !== undefined) useRouterStore.setState({ historyIndex: saved, historyEnd: saved });
      }, 1000);
    }
    return;
  }
  try {
    sessionStorage.setItem(historyKey, String(index + 1));
  } catch {}
  return index + 1;
}

type RouterState = {
  route: Route;
  previousRoute: Route;
  historyIndex: number;
  historyEnd: number;
  navigate: (next: Route | { screen: "agent"; threadId?: string } | { screen: "settings"; tab: SettingsTab; providerId?: string }, options?: { replace?: boolean }) => void;
  goBack: (fallback?: Route) => void;
  syncFromLocation: () => void;
};

export function isPageScreen(screen: string) {
  return screen === "tasks" || screen === "issue" || screen === "inbox" || screen === "projectless";
}

export function underlyingRoute(state: RouterState): Route {
  return state.route.screen === "settings" ? state.previousRoute : state.route;
}

export const useRouterStore = create<RouterState>((set, get) => ({
  route: readWindowHash(true),
  historyIndex: historyIndex(),
  historyEnd: readHistoryEnd(),
  previousRoute: { screen: "workspaces" },
  navigate: (input, options) => {
    const next: Route = input.screen === "agent" ? { ...input, screen: "workspaces" }
      : input.screen === "settings" && "tab" in input ? { screen: "settings", settingsSection: input.tab, providerId: input.providerId }
      : input;
    const current = get().route;
    const prev =
      current.screen !== next.screen && (current.screen !== "welcome" || next.screen === "settings") && current.screen !== "settings"
        ? current
        : get().previousRoute;
    const targetHash = formatHash(next);
    const pushed = writeHistory(targetHash, !!options?.replace);
    const index = pushed ?? historyIndex();
    const end = pushed ?? get().historyEnd;
    set({ route: next, previousRoute: prev, historyIndex: index, historyEnd: end });
  },
  goBack: (fallback = { screen: "workspaces" }) => {
    const prev = get().previousRoute;
    const target = prev && prev.screen !== get().route.screen ? prev : fallback;
    get().navigate(target);
  },
  syncFromLocation: () => {
    clearTimeout(pendingHistory);
    const next = readWindowHash();
    const current = get().route;
    const index = historyIndex();
    if (formatHash(next) === formatHash(current)) {
      if (index !== get().historyIndex) set({ historyIndex: index });
      return;
    }
    const prev =
      current.screen !== next.screen && (current.screen !== "welcome" || next.screen === "settings") && current.screen !== "settings"
        ? current
        : get().previousRoute;
    set({ route: next, previousRoute: prev, historyIndex: index });
  },
}));

useRouterStore.subscribe((state, previous) => {
  if (state.route === previous.route) return;
  const hash = startupHash(state.route);
  if (hash !== startupHash(previous.route)) rememberStartupHash(hash);
});
