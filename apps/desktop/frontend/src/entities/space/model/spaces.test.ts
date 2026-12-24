// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS, useSettingsStore } from "../../settings/model/settings-store";
import { useProjectsStore } from "../../project/model/projects-store";
import { useWorkspacesStore } from "../../workspace/model/workspaces-store";
import type { Project, Workspace } from "../../workspace/model/generated-workspace";
import { useRouterStore } from "../../../shared/router/hash-router";
import { activeSpaceId, nextSpace, projectSettings, selectSpace, spaceAccount, useSpaceState, visitWorkspace } from "./spaces";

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

  it("keeps the open workspace when the space is empty", () => {
    useProjectsStore.setState({ byId: { api: project("api", "work") } });
    open("api-main");
    selectSpace("study");
    expect(opened()).toBe("api-main");
  });

  it("does not leave another page when the space changes", () => {
    visitWorkspace("api-main", true);
    useRouterStore.setState({ route: { screen: "tasks" } });
    selectSpace("work");
    expect(useRouterStore.getState().route.screen).toBe("tasks");
  });

  it("follows a workspace opened from another space", () => {
    selectSpace("work");
    visitWorkspace("thesis-main", true);
    expect(activeSpaceId()).toBe("study");
    visitWorkspace("loose-main", true);
    expect(activeSpaceId()).toBe("");
    visitWorkspace("api-main", true);
    expect(activeSpaceId()).toBe("");
  });

  it("cycles through all projects and every space", () => {
    const seen = [1, 2, 3].map(() => {
      nextSpace();
      return activeSpaceId();
    });
    expect(seen).toEqual(["work", "study", ""]);
  });

  it("shows all projects after the selected space is deleted", () => {
    selectSpace("work");
    useSettingsStore.setState({ settings: { ...DEFAULT_APP_SETTINGS, spaces: [space("study")] } });
    expect(activeSpaceId()).toBe("");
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

    const hosted = {
      accounts: [{ id: "company", provider: "GitHub" }, { id: "lab", provider: "GitLab" }],
      active: { GitHub: "personal", GitLab: "lab" },
    };
    expect(spaceAccount(hosted, work, "GitHub")).toBe("company");
    expect(spaceAccount(hosted, work, "GitLab")).toBe("");
    expect(spaceAccount({ ...hosted, accounts: [] }, work, "GitHub")).toBe("personal");
    expect(spaceAccount(hosted, undefined, "GitLab")).toBe("lab");
  });
});
