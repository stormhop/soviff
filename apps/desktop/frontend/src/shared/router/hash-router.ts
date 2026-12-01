import { create } from "zustand";
import type { SettingsTab } from "../../pages/settings/ui/SettingsScreen";

export type Route =
  | { screen: "welcome" }
  | { screen: "agent"; threadId?: string }
  | { screen: "review"; mode?: string; repo?: string; base?: string; head?: string; path?: string; sourceRepo?: string }
  | { screen: "settings"; tab: SettingsTab; providerId?: string };

const SETTINGS_TABS = new Set<SettingsTab>([
  "general",
  "appearance",
  "notifications",
  "keyboard",
  "providers",
  "harness",
  "permissions",
  "instructions",
  "git",
]);

function normalizeSettingsTab(raw: string | undefined): SettingsTab {
  if (raw && SETTINGS_TABS.has(raw as SettingsTab)) {
    return raw as SettingsTab;
  }
  return "providers";
}

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#\/?/, "");
  if (!cleaned) return { screen: "agent" };
  const [pathPart, queryPart] = cleaned.split("?");
  const segments = pathPart.split("/").filter(Boolean);
  const head = segments[0];
  const params = new URLSearchParams(queryPart || "");

  if (head === "welcome") {
    return { screen: "welcome" };
  }
  if (head === "review") {
    return { screen: "review", ...Object.fromEntries(["mode","repo","base","head","path","sourceRepo"].filter(k => params.has(k)).map(k => [k, params.get(k)!])) };
  }
  if (head === "settings") {
    const tab = normalizeSettingsTab(segments[1]);
    const providerId = params.get("provider") || undefined;
    return providerId ? { screen: "settings", tab, providerId } : { screen: "settings", tab };
  }
  if (head === "agent") {
    try {
      const threadId = segments[1] ? decodeURIComponent(segments[1]) : undefined;
      return threadId ? { screen: "agent", threadId } : { screen: "agent" };
    } catch {
      return { screen: "agent" };
    }
  }
  return { screen: "agent" };
}

export function formatHash(route: Route): string {
  if (route.screen === "welcome") return "#/welcome";
  if (route.screen === "review") {
    const params = new URLSearchParams();
    for (const key of ["mode","repo","base","head","path","sourceRepo"] as const) {
      if (route[key]) params.set(key, route[key]!);
    }
    return "#/review" + (params.size ? "?" + params.toString() : "");
  }
  if (route.screen === "settings") {
    const base = `#/settings/${route.tab}`;
    return route.providerId ? `${base}?provider=${encodeURIComponent(route.providerId)}` : base;
  }
  return route.threadId ? `#/agent/${encodeURIComponent(route.threadId)}` : "#/agent";
}

function readWindowHash(): Route {
  if (typeof window === "undefined") return { screen: "agent" };
  return parseHash(window.location.hash);
}

type RouterState = {
  route: Route;
  previousRoute: Route;
  navigate: (next: Route, options?: { replace?: boolean }) => void;
  goBack: (fallback?: Route) => void;
  syncFromLocation: () => void;
};

export const useRouterStore = create<RouterState>((set, get) => ({
  route: readWindowHash(),
  previousRoute: { screen: "agent" },
  navigate: (next, options) => {
    const current = get().route;
    const prev =
      current.screen !== next.screen && current.screen !== "welcome" && current.screen !== "settings"
        ? current
        : get().previousRoute;
    const targetHash = formatHash(next);
    if (typeof window !== "undefined" && window.location.hash !== targetHash) {
      if (options?.replace) {
        window.history.replaceState(null, "", targetHash);
      } else {
        window.location.hash = targetHash;
      }
    }
    set({ route: next, previousRoute: prev });
  },
  goBack: (fallback = { screen: "agent" }) => {
    const prev = get().previousRoute;
    const target = prev && prev.screen !== get().route.screen ? prev : fallback;
    get().navigate(target);
  },
  syncFromLocation: () => {
    const next = readWindowHash();
    const current = get().route;
    if (formatHash(next) === formatHash(current)) return;
    const prev =
      current.screen !== next.screen && current.screen !== "welcome" && current.screen !== "settings"
        ? current
        : get().previousRoute;
    set({ route: next, previousRoute: prev });
  },
}));
