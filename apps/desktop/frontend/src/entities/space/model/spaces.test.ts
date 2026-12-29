// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS, useSettingsStore } from "../../settings/model/settings-store";
import { useProjectsStore } from "../../project/model/projects-store";
import { useWorkspacesStore } from "../../workspace/model/workspaces-store";
import type { Project, Workspace } from "../../workspace/model/generated-workspace";
import { useRouterStore } from "../../../shared/router/hash-router";
import { activeSpaceId, nextSpace, outsideActiveSpace, projectSettings, projectSpaceId, selectSpace, spaceAccount, spaceConnected, spaceName, useSpaceState, visitWorkspace } from "./spaces";

const space = (id: string) => ({ id, name: id, color: "blue", icon: "briefcase" });
const project = (id: string, spaceId?: string) => ({ id, spaceId, displayName: id }) as Project;
const workspace = (id: string, projectId: string) => ({ id, projectId }) as Workspace;
const open = (workspaceId: string) => useRouterStore.setState({ route: { screen: "workspaces", workspaceId } });
const opened = () => {
  const route = useRouterStore.getState().route;
  return "workspaceId" in route ? route.workspaceId : undefined;
};

describe("spaces", () => {
  beforeEach(() => {
    useSettingsStore.setState({ settings: { ...DEFAULT_APP_SETTINGS, spaces: [space("work"), space("study")] } });
    useProjectsStore.setState({
      byId: { api: project("api", "work"), thesis: project("thesis", "study"), loose: project("loose", "deleted") },
    });
    useWorkspacesStore.setState({
      byId: { "api-main": workspace("api-main", "api"), "thesis-main": workspace("thesis-main", "thesis"), "loose-main": workspace("loose-main", "loose") },
    });
    useSpaceState.setState({ selected: "", lastWorkspace: {} });
  });

  it("returns to the last workspace of each space", () => {
    visitWorkspace("api-main", true);
    visitWorkspace("thesis-main", true);
    open("thesis-main");
    selectSpace("work");
    expect(activeSpaceId()).toBe("work");
    expect(opened()).toBe("api-main");
  });

  it("opens the home screen of a space that was not visited yet", () => {
    open("api-main");
    selectSpace("study");
    expect(activeSpaceId()).toBe("study");
    expect(useRouterStore.getState().route).toEqual({ screen: "welcome", homeWorkspaceId: "thesis-main" });
  });

  it("shows the home of an empty space instead of a project from another one", () => {
    useProjectsStore.setState({ byId: { api: project("api", "work") } });
    open("api-main");
    selectSpace("study");
    expect(useRouterStore.getState().route).toEqual({ screen: "welcome" });
  });

  it("does not leave another page when the space changes", () => {
    visitWorkspace("api-main", true);
    useRouterStore.setState({ route: { screen: "tasks" } });
    selectSpace("work");
    expect(useRouterStore.getState().route.screen).toBe("tasks");
  });

  it.each(["Jira", "GitLab", "GitHub"] as const)("leaves %s for the home of a space without it", (source) => {
    const connected = { ...space("work"), accounts: { [source]: "one" } };
    const paused = { ...space("study"), pausedAccounts: { [source]: "one" } };
    useSettingsStore.setState({ settings: { ...DEFAULT_APP_SETTINGS, spaces: [connected, paused] } });
    useRouterStore.setState({ route: { screen: "tasks", source } });
    selectSpace("work");
    expect(useRouterStore.getState().route).toEqual({ screen: "tasks", source });
    selectSpace("study");
    expect(useRouterStore.getState().route).toEqual({ screen: "welcome", homeWorkspaceId: "thesis-main" });
  });

  it("leaves an open issue when the space has no such service", () => {
    useRouterStore.setState({ route: { screen: "issue", source: "GitHub", repo: "acme/api", number: 7, spaceId: "work" } });
    useProjectsStore.setState({ byId: { api: project("api", "work") } });
    selectSpace("study");
    expect(useRouterStore.getState().route).toEqual({ screen: "welcome" });
  });

  it("closes settings to the home of a space without the service", () => {
    useRouterStore.setState({
      route: { screen: "settings", settingsSection: "general" },
      previousRoute: { screen: "tasks", source: "GitHub" },
    });
    selectSpace("study");
    expect(useRouterStore.getState().route.screen).toBe("settings");
    useRouterStore.getState().goBack();
    expect(useRouterStore.getState().route).toEqual({ screen: "welcome", homeWorkspaceId: "thesis-main" });
  });

  it("follows a workspace opened from another space", () => {
    selectSpace("work");
    visitWorkspace("thesis-main", true);
    expect(activeSpaceId()).toBe("study");
    visitWorkspace("loose-main", true);
    expect(activeSpaceId()).toBe("work");
  });

  it("cycles through every space", () => {
    const seen = [1, 2, 3].map(() => {
      nextSpace();
      return activeSpaceId();
    });
    expect(seen).toEqual(["study", "work", "study"]);
  });

  it("always has an active space", () => {
    expect(activeSpaceId()).toBe("work");
    selectSpace("study");
    useSettingsStore.setState({ settings: { ...DEFAULT_APP_SETTINGS, spaces: [space("work")] } });
    expect(activeSpaceId()).toBe("work");
  });

  it("puts projects of a deleted space into the first one", () => {
    const { spaces } = useSettingsStore.getState().settings;
    expect(projectSpaceId(project("loose", "deleted"), spaces)).toBe("work");
    selectSpace("study");
    expect(outsideActiveSpace()("loose")).toBe(true);
    selectSpace("work");
    expect(outsideActiveSpace()("loose")).toBe(false);
  });

  it("names the default space", () => {
    expect(spaceName({ name: "" })).toBe("My space");
    expect(spaceName({ name: "Work" })).toBe("Work");
  });

  it("uses the agent, permissions and account chosen for a space", () => {
    const work = { ...space("work"), provider: "claude", permissionMode: "ask", accounts: { GitHub: "company", GitLab: "cli" } };
    const settings = {
      ...DEFAULT_APP_SETTINGS, provider: "codex", agentPermissionOverrides: { claude: "auto" }, spaces: [work, space("study")],
    };
    useSettingsStore.setState({ settings });
    expect(projectSettings("api")).toMatchObject({ provider: "claude", agentPermissionDefault: "ask", agentPermissionOverrides: {} });
    expect(projectSettings("thesis")).toBe(settings);
    useSettingsStore.setState({ settings: { ...settings, disabledAgents: ["claude"] } });
    expect(projectSettings("api").provider).toBe("codex");

    expect(spaceAccount(work, "GitHub")).toBe("company");
    expect(spaceAccount(work, "GitLab")).toBe("");
    expect(spaceConnected(work, "GitLab")).toBe(true);
    expect(spaceConnected(work, "Jira")).toBe(false);
    expect(spaceAccount(undefined, "GitLab")).toBe("");
  });
});
