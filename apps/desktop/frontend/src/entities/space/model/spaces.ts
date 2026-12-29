import { useMemo } from "react";
import { create } from "zustand";
import type { Space } from "../../session/model/generated";
import type { Project, Workspace } from "../../workspace/model/generated-workspace";
import { useProjectsStore } from "../../project/model/projects-store";
import { useSettingsStore, type AppSettings } from "../../settings/model/settings-store";
import { useWorkspacesStore } from "../../workspace/model/workspaces-store";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { underlyingRoute, useRouterStore, type Route } from "../../../shared/router/hash-router";

type SpaceState = { selected: string; lastWorkspace: Record<string, string> };

const storageKey = "sidebar.space";

function readState(): SpaceState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    return {
      selected: typeof saved?.selected === "string" ? saved.selected : "",
      lastWorkspace: saved?.lastWorkspace && typeof saved.lastWorkspace === "object" ? saved.lastWorkspace : {},
    };
  } catch {
    return { selected: "", lastWorkspace: {} };
  }
}

export const useSpaceState = create<SpaceState>(readState);
useSpaceState.subscribe((state) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {}
});

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey) useSpaceState.setState(readState());
  });
}

export function projectSpaceId(project: Pick<Project, "spaceId"> | undefined, spaces: Space[]) {
  return spaces.some((space) => space.id === project?.spaceId) ? project!.spaceId! : (spaces[0]?.id ?? "");
}

export const spaceName = (space: Pick<Space, "name">) => space.name || msg("My space");

export const useSpaces = () => useSettingsStore((s) => s.settings.spaces);

const currentSpace = (spaces: Space[], selected: string) => spaces.find((space) => space.id === selected) ?? spaces.at(0);

export function useActiveSpace() {
  const spaces = useSpaces();
  const selected = useSpaceState((s) => s.selected);
  return currentSpace(spaces, selected);
}

export function activeSpaceId() {
  return currentSpace(useSettingsStore.getState().settings.spaces, useSpaceState.getState().selected)?.id ?? "";
}

export const cliAccount = "cli";

export function spaceAccount(space: Space | undefined, provider: string) {
  const id = space?.accounts?.[provider];
  return !id || id === cliAccount ? "" : id;
}

export const pausedAccount = (space: Space | undefined, provider: string) =>
  space?.accounts?.[provider] ? undefined : space?.pausedAccounts?.[provider];

export const accountUsed = (space: Space, provider: string, id: string) =>
  space.accounts?.[provider] === id || space.pausedAccounts?.[provider] === id;

export const spaceConnected = (space: Space | undefined, provider: string) => !!space?.accounts?.[provider];

const SAVE_ATTEMPTS = 3;
let savingSpaces: Promise<unknown> = Promise.resolve();

export function saveSpaces(change: (spaces: Space[]) => Space[]): Promise<void> {
  const run = savingSpaces.then(async () => {
    for (let attempt = 1; ; attempt++) {
      const current = useSettingsStore.getState().settings.spaces;
      try {
        await api("settings/set", { patch: { spaces: change(current) }, expectedSpaces: current });
        await useSettingsStore.getState().loadSettings();
        return;
      } catch (error) {
        if ((error as { code?: string }).code !== "spaces_changed" || attempt === SAVE_ATTEMPTS) throw error;
        await useSettingsStore.getState().loadSettings();
      }
    }
  });
  savingSpaces = run.catch(() => undefined);
  return run;
}

export function changeSpace(id: string, change: (space: Space) => Partial<Space>) {
  return saveSpaces((spaces) => spaces.map((space) => space.id === id ? { ...space, ...change(space) } : space));
}

export function settingsForSpace(settings: AppSettings, id: string | undefined): AppSettings {
  const space = id ? settings.spaces.find((item) => item.id === id) : undefined;
  const provider = space?.provider && !settings.disabledAgents.includes(space.provider) ? space.provider : "";
  const mode = space?.permissionMode as AppSettings["newWorkspaceMode"];
  if (!provider && !mode) return settings;
  return {
    ...settings,
    ...(provider && {
      provider,
      newWorkspaceAgent: settings.newWorkspaceAgent && provider,
    }),
    ...(mode && { agentPermissionDefault: mode, agentPermissionOverrides: {}, newWorkspaceMode: mode }),
  };
}

export function useProjectSettings(projectId: string | undefined) {
  const settings = useSettingsStore((s) => s.settings);
  const space = useProjectsStore((s) => projectId ? s.byId[projectId]?.spaceId : undefined);
  return useMemo(() => settingsForSpace(settings, space), [settings, space]);
}

export function projectSettings(projectId: string | undefined) {
  const project = projectId ? useProjectsStore.getState().byId[projectId] : undefined;
  return settingsForSpace(useSettingsStore.getState().settings, project?.spaceId);
}

export const workspaceSettings = (workspaceId: string) =>
  projectSettings(useWorkspacesStore.getState().byId[workspaceId]?.projectId);

export function useSpaceAccountsKey() {
  const spaces = useSpaces();
  const projects = useProjectsStore((s) => s.byId);
  return useMemo(() => {
    const accounts = new Map(spaces.map((space) => [space.id, JSON.stringify(space.accounts ?? {})]));
    return Object.values(projects)
      .map((project) => project.id + (accounts.get(project.spaceId ?? "") ?? "{}"))
      .sort()
      .join();
  }, [spaces, projects]);
}

export function outsideActiveSpace() {
  const active = activeSpaceId();
  const { spaces } = useSettingsStore.getState().settings;
  const projects = useProjectsStore.getState().byId;
  return (projectId?: string) => !!projectId && !!projects[projectId] && projectSpaceId(projects[projectId], spaces) !== active;
}

export function projectSpaceName(projectId: string) {
  const { spaces } = useSettingsStore.getState().settings;
  const id = projectSpaceId(useProjectsStore.getState().byId[projectId], spaces);
  const space = spaces.find((item) => item.id === id);
  return space && spaceName(space);
}

export function workspaceSpaceId(workspaceId: string) {
  const workspace = useWorkspacesStore.getState().byId[workspaceId];
  const project = workspace && useProjectsStore.getState().byId[workspace.projectId];
  return projectSpaceId(project, useSettingsStore.getState().settings.spaces);
}

export function showSpace(id: string) {
  useSpaceState.setState({ selected: id });
}

export function visitWorkspace(workspaceId: string, follow: boolean) {
  const id = workspaceSpaceId(workspaceId);
  if (id) useSpaceState.setState((state) => ({ lastWorkspace: { ...state.lastWorkspace, [id]: workspaceId } }));
  if (follow && activeSpaceId() !== id) showSpace(id);
}

function spaceWorkspace(id: string) {
  const { byId } = useWorkspacesStore.getState();
  const last = byId[useSpaceState.getState().lastWorkspace[id]];
  const usable = (workspace: Workspace | undefined) =>
    !!workspace && !workspace.isArchived && workspaceSpaceId(workspace.id) === id;
  if (usable(last)) return { workspace: last, visited: true };
  const workspace = Object.values(byId)
    .filter((item) => usable(item) && !item.isSleeping && !item.pathUnavailable && !item.prunable)
    .sort((a, b) => (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""))[0];
  return { workspace, visited: false };
}

function spaceHome(id: string): Route {
  const { workspace } = spaceWorkspace(id);
  return { screen: "welcome", ...(workspace && { homeWorkspaceId: workspace.id }) };
}

export function selectSpace(id: string) {
  showSpace(id);
  const router = useRouterStore.getState();
  const { route, navigate } = router;
  const page = underlyingRoute(router);
  if ((page.screen === "tasks" || page.screen === "issue") && page.source) {
    const space = useSettingsStore.getState().settings.spaces.find((item) => item.id === id);
    if (spaceConnected(space, page.source)) return;
    if (route.screen === "settings") useRouterStore.setState({ previousRoute: spaceHome(id) });
    else navigate(spaceHome(id), { replace: true });
    return;
  }
  if (route.screen !== "workspaces" && route.screen !== "welcome") return;
  const current = route.screen === "workspaces" ? route.workspaceId : route.homeWorkspaceId;
  if (current && workspaceSpaceId(current) === id) return;
  const { workspace, visited } = spaceWorkspace(id);
  if (!workspace) return navigate({ screen: "welcome" });
  if (visited) navigate({ screen: "workspaces", workspaceId: workspace.id });
  else navigate({ screen: "welcome", homeWorkspaceId: workspace.id });
}

export function nextSpace() {
  const ids = useSettingsStore.getState().settings.spaces.map((space) => space.id);
  selectSpace(ids[(ids.indexOf(activeSpaceId()) + 1) % ids.length]);
}
