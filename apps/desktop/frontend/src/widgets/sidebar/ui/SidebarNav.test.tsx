// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { ShellTitlebar } from "../../app-shell/ui/ShellChrome";
import { RailPageHeader } from "../../../pages/rail-page/RailPage";
import { accountsKey, jiraKey, reportAccount, useAccountHealth } from "../../../features/spaces/connections";
import { SidebarNav } from "./SidebarNav";

const titlebar = () => render(<TooltipProvider><ShellTitlebar /></TooltipProvider>);
const nav = (accounts: Record<string, string>, pausedAccounts?: Record<string, string>, unread = 0, waiting = 0) => {
  const { settings } = useSettingsStore.getState();
  useSettingsStore.setState({ settings: { ...settings, spaces: [{ id: "work", name: "Work", color: "blue", icon: "briefcase", accounts, pausedAccounts }] } });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(accountsKey, { accounts: [{ id: "lab", provider: "GitLab", host: "gitlab.work.test", login: "me" }] });
  client.setQueryData(jiraKey, { connected: true, sites: [{ id: "site", siteUrl: "https://jira.work.test", email: "", displayName: "jira" }] });
  return render(<QueryClientProvider client={client}><TooltipProvider><SidebarNav waiting={waiting} summary={{
    unread, waiting: [], services: { work: { GitLab: 3, GitHub: 101 }, other: { GitLab: 77 } },
  }} /></TooltipProvider></QueryClientProvider>);
};
const labels = () => screen.getAllByRole("button").map((item) => item.getAttribute("aria-label"));

describe("Sidebar navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAccountHealth.setState({ rejected: {}, accepted: {} });
    useWorkspaceStore.setState({ sidebarOpen: true });
    useRouterStore.setState({ route: { screen: "workspaces", workspaceId: "w-1" } });
  });
  afterEach(cleanup);

  it("shows the same title bar on workspaces and tasks", () => {
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar"]);
    cleanup();
    useRouterStore.setState({ route: { screen: "tasks" } });
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar"]);
  });

  it("keeps history on the section when the sidebar is hidden", () => {
    useWorkspaceStore.setState({ sidebarOpen: false });
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar"]);
    cleanup();
    useRouterStore.setState({ route: { screen: "tasks" } });
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar"]);
    render(<TooltipProvider><RailPageHeader title="Jira">{null}</RailPageHeader></TooltipProvider>);
    expect(labels()).toEqual(["Toggle sidebar", "Go back", "Go forward"]);
  });

  it("opens Jira and GitLab directly, highlighting only the selected source", () => {
    nav({ Jira: "site", GitLab: "lab" });
    const jira = screen.getByRole("button", { name: "Jira" });
    const gitlab = screen.getByRole("button", { name: "GitLab" });
    expect(screen.queryByRole("button", { name: "GitHub" })).toBeNull();
    expect(jira.getAttribute("aria-current")).toBeNull();
    fireEvent.click(jira);
    expect(useRouterStore.getState().route).toEqual({ screen: "tasks", source: "Jira" });
    expect(jira.getAttribute("aria-current")).toBe("page");
    fireEvent.click(gitlab);
    expect(useRouterStore.getState().route).toEqual({ screen: "tasks", source: "GitLab" });
    expect(jira.getAttribute("aria-current")).toBeNull();
    expect(gitlab.getAttribute("aria-current")).toBe("page");
  });

  it("lists the services of the space with their servers", () => {
    nav({ GitLab: "lab", GitHub: "cli" });
    expect(labels()).toEqual(["Activity inbox", "GitLab", "GitHub", "Settings"]);
    expect(screen.getByRole("button", { name: "GitLab" }).textContent).toBe("3");
    expect(screen.getByRole("button", { name: "GitHub" }).textContent).toBe("99+");
    expect(screen.getByRole("button", { name: "GitLab" }).getAttribute("aria-description")).toContain("gitlab.work.test");
    expect(screen.getByRole("button", { name: "GitHub" }).getAttribute("aria-description")).toContain("github.com");
  });

  it("offers to connect services in a space without them", () => {
    nav({});
    fireEvent.click(screen.getByRole("button", { name: "Connect Jira, GitLab or GitHub…" }));
    expect(useRouterStore.getState().route).toMatchObject({ screen: "settings", settingsSection: "space-work" });
  });

  it("marks only the account whose token was rejected", () => {
    reportAccount("GitLab", "lab", Object.assign(new Error("401"), { code: "unauthorized" }));
    reportAccount("Jira", "site", new Error("Timeout"));
    nav({ Jira: "site", GitLab: "lab" });
    expect(screen.getAllByRole("img", { name: "Token rejected" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "GitLab" }).querySelector(".ws-nav-rejected")).toBeTruthy();
    cleanup();
    reportAccount("GitLab", "lab", null);
    nav({ Jira: "site", GitLab: "lab" });
    expect(screen.queryByRole("img", { name: "Token rejected" })).toBeNull();
  });

  it("offers the space settings when all services are off", () => {
    nav({ Jira: "site" }, { GitLab: "lab" });
    expect(labels()).toEqual(["Activity inbox", "Jira", "Settings"]);
    cleanup();
    nav({}, { Jira: "site", GitLab: "lab" });
    expect(labels()).toEqual(["Activity inbox", "Connect Jira, GitLab or GitHub…", "Settings"]);
  });

  it("ignores a cached error that is older than the new token", () => {
    const refused = Object.assign(new Error("401"), { code: "unauthorized" });
    reportAccount("GitLab", "lab", refused, 100);
    expect(useAccountHealth.getState().rejected["GitLab:lab"]).toBe(true);
    reportAccount("GitLab", "lab", null, 200);
    reportAccount("GitLab", "lab", refused, 100);
    expect(useAccountHealth.getState().rejected["GitLab:lab"]).toBe(false);
    reportAccount("GitLab", "lab", refused, 300);
    expect(useAccountHealth.getState().rejected["GitLab:lab"]).toBe(true);
  });

  it("prioritizes waiting chats and opens the inbox without replacing the sidebar", async () => {
    useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: "w-1" });
    nav({ Jira: "site" }, undefined, 2, 1);
    const inbox = screen.getByRole("button", { name: "Activity inbox" });
    expect(inbox.textContent).toBe("1");
    expect(inbox.querySelector("[data-waiting]")).toBeTruthy();
    fireEvent.click(inbox);
    expect(useRouterStore.getState().route.screen).toBe("inbox");
    expect(inbox.getAttribute("aria-current")).toBe("page");
    await act(async () => {
      const changed = new Promise<void>(resolve => window.addEventListener("hashchange", () => resolve(), { once: true }));
      fireEvent.click(inbox);
      await changed;
      useRouterStore.getState().syncFromLocation();
    });
    expect(useRouterStore.getState().route.screen).toBe("workspaces");
    cleanup();
    nav({}, undefined, 120);
    const unread = screen.getByRole("button", { name: "Activity inbox" });
    expect(unread.textContent).toBe("99+");
    expect(unread.getAttribute("aria-description")).toBe("Unread: 120");
    expect(unread.querySelector("[data-waiting]")).toBeNull();
  });

  it("keeps settings last when every service is connected", () => {
    nav({ Jira: "site", GitLab: "lab", GitHub: "cli" });
    expect(labels()).toEqual(["Activity inbox", "Jira", "GitLab", "GitHub", "Settings"]);
  });
});
