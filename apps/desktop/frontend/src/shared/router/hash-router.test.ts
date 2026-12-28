import { describe, expect, it, vi } from "vitest";
import { formatHash, parseHash, useRouterStore } from "./hash-router";

describe("hash router", () => {
  it("round trips workspace, tab and future screen links", () => {
    const route = { screen: "workspaces" as const, workspaceId: "work+1", tabId: "chat/thread" };
    expect(parseHash(formatHash(route))).toEqual(route);
    expect(parseHash(formatHash({ screen: "projectless" }))).toEqual({ screen: "projectless" });
    expect(parseHash("#screen=projectless&ws=ignored&thread=chat%2B1")).toEqual({ screen: "projectless", threadId: "chat+1" });
    expect(formatHash({ screen: "projectless", threadId: "chat+1" })).toBe("#screen=projectless&thread=chat%2B1");
    expect(parseHash(formatHash({ screen: "inbox" }))).toEqual({ screen: "inbox" });
    expect(parseHash(formatHash({ screen: "tasks" }))).toEqual({ screen: "tasks" });
    for (const source of ["Jira", "GitLab", "GitHub"] as const) {
      const tasks = { screen: "tasks", source } as const;
      expect(parseHash(formatHash(tasks))).toEqual(tasks);
    }
    const issues = { screen: "tasks", source: "GitLab", issues: true } as const;
    expect(parseHash(formatHash(issues))).toEqual(issues);
    expect(parseHash("#screen=tasks&source=Jira&view=issues")).toEqual({ screen: "tasks", source: "Jira" });
    expect(parseHash("#screen=tasks&source=other")).toEqual({ screen: "tasks" });
    expect(parseHash("#screen=skills")).toEqual({ screen: "settings", settingsSection: "skills" });
    expect(parseHash("#screen=agents&ws=work")).toEqual({ screen: "workspaces", workspaceId: "work" });
    expect(parseHash("#screen=dashboard")).toEqual({ screen: "workspaces" });
    expect(parseHash("#screen=activity")).toEqual({ screen: "workspaces" });
    expect(parseHash("#screen=automations")).toEqual({ screen: "workspaces" });
    expect(parseHash("#thread=old")).toEqual({ screen: "workspaces", threadId: "old" });
    expect(parseHash("#screen=review")).toEqual({ screen: "workspaces" });
  });

  it("parses and formats all application routes", () => {
    expect(parseHash("")).toEqual({ screen: "workspaces" });
    expect(parseHash("#/agent")).toEqual({ screen: "workspaces" });
    expect(parseHash("#/agent/thread-42")).toEqual({ screen: "workspaces", threadId: "thread-42" });
    expect(parseHash("#/agent/%E0%A4%A")).toEqual({ screen: "workspaces" });
    const home = { screen: "welcome" as const, homeWorkspaceId: "work+1" };
    expect(parseHash(formatHash(home))).toEqual(home);
    expect(parseHash("#/welcome")).toEqual({ screen: "welcome" });
    expect(parseHash("#/review")).toEqual({ screen: "review" });
    expect(parseHash("#/settings")).toEqual({ screen: "settings", settingsSection: "general" });
    expect(parseHash("#/settings/harness")).toEqual({ screen: "settings", settingsSection: "harness" });
    expect(parseHash("#/settings/providers?provider=codex")).toEqual({
      screen: "settings",
      settingsSection: "providers",
      providerId: "codex",
    });
    expect(parseHash("#/settings/unknown")).toEqual({ screen: "settings", settingsSection: "general" });

    expect(formatHash({ screen: "welcome" })).toBe("#/welcome");
    expect(formatHash({ screen: "review" })).toBe("#/review");
    expect(formatHash({ screen: "workspaces" })).toBe("#screen=workspaces");
    expect(formatHash({ screen: "workspaces", threadId: "abc" })).toBe("#screen=workspaces&thread=abc");
    expect(formatHash({ screen: "settings", settingsSection: "git" })).toBe("#screen=settings&sec=git");
    expect(formatHash({ screen: "settings", settingsSection: "providers", providerId: "claude" })).toBe(
      "#screen=settings&sec=providers&provider=claude",
    );
  });
});

it("continues navigating when WebKit throttles history and retries only the latest route", () => {
  const initial = useRouterStore.getState();
  const location = { hash: "#screen=workspaces", search: "" };
  const history = {
    state: { soviffHistoryIndex: 2 },
    replaceState: vi.fn(),
    pushState: vi.fn().mockImplementation(() => { throw new DOMException("Throttled", "SecurityError"); }),
  };
  vi.useFakeTimers();
  vi.stubGlobal("window", { history, location });
  try {
    initial.navigate({ screen: "welcome" });
    initial.navigate({ screen: "tasks" });
    expect(useRouterStore.getState().route.screen).toBe("tasks");
    expect(useRouterStore.getState().historyIndex).toBe(2);
    expect(history.replaceState).not.toHaveBeenCalled();
    history.pushState.mockReset();
    vi.advanceTimersByTime(1000);
    expect(history.pushState).toHaveBeenCalledTimes(1);
    expect(history.pushState).toHaveBeenCalledWith({ soviffHistoryIndex: 3 }, "", "#screen=tasks");
    expect(useRouterStore.getState().historyIndex).toBe(3);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    useRouterStore.setState(initial);
  }
});
