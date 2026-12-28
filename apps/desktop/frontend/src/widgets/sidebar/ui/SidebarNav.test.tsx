// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { ShellTitlebar } from "../../app-shell/ui/ShellChrome";
import { accountsKey, jiraKey, reportAccount, useAccountHealth } from "../../../features/spaces/connections";
import { SidebarFooter, SidebarNav } from "./SidebarNav";

const toggleActivity = vi.fn();
const titlebar = () => render(<TooltipProvider><ShellTitlebar /></TooltipProvider>);
const footer = (unread = 0, waiting = 0) =>
  render(<TooltipProvider><SidebarFooter unread={unread} waiting={waiting} activityOpen={false} toggleActivity={toggleActivity} /></TooltipProvider>);
const nav = (accounts: Record<string, string>, pausedAccounts?: Record<string, string>) => {
  const { settings } = useSettingsStore.getState();
  useSettingsStore.setState({ settings: { ...settings, spaces: [{ id: "work", name: "Work", color: "blue", icon: "briefcase", accounts, pausedAccounts }] } });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(accountsKey, { accounts: [{ id: "lab", provider: "GitLab", host: "gitlab.work.test", login: "me" }] });
  client.setQueryData(jiraKey, { connected: true, sites: [{ id: "site", siteUrl: "https://jira.work.test", email: "", displayName: "jira" }] });
  return render(<QueryClientProvider client={client}><SidebarNav /></QueryClientProvider>);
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
    expect(labels()).toEqual(["Toggle sidebar", "Go back", "Go forward"]);
    cleanup();
    useRouterStore.setState({ route: { screen: "tasks" } });
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar", "Go back", "Go forward"]);
  });

  it("keeps a way back from tasks when the sidebar is hidden", () => {
    useWorkspaceStore.setState({ sidebarOpen: false });
    titlebar();
    expect(labels()).toEqual(["Toggle sidebar"]);
    cleanup();
    useRouterStore.setState({ route: { screen: "tasks" } });
    titlebar();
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
    expect(labels()).toEqual(["GitLab", "GitHub"]);
    expect(screen.getByRole("button", { name: "GitLab" }).textContent).toContain("gitlab.work.test");
    expect(screen.getByRole("button", { name: "GitHub" }).textContent).toContain("github.com");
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

  it("hides services that are off and does not ask to connect them", () => {
    nav({ Jira: "site" }, { GitLab: "lab" });
    expect(labels()).toEqual(["Jira"]);
    cleanup();
    nav({}, { Jira: "site", GitLab: "lab" });
    expect(screen.queryAllByRole("button")).toEqual([]);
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

  it("keeps both waiting chats and unread events visible", () => {
    footer(2, 1);
    expect(screen.getByRole("button", { name: "1 needs you" }).textContent).toBe("1");
    expect(screen.getByRole("button", { name: "Unread: 2" }).textContent).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Activity inbox" }));
    expect(toggleActivity).toHaveBeenCalledOnce();
    cleanup();
    footer(120, 0);
    expect(screen.getByRole("button", { name: "Unread: 120" }).textContent).toBe("99+");
  });

  it("labels settings at the bottom of the sidebar", () => {
    footer();
    expect(screen.getByRole("button", { name: "Settings" }).textContent).toContain("Settings");
  });
});
