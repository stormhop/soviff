import { useMemo } from "react";
import { create } from "zustand";
import type { Space } from "../../session/model/generated";
import type { Project, Workspace } from "../../workspace/model/generated-workspace";
import { useProjectsStore } from "../../project/model/projects-store";
import { useSettingsStore, type AppSettings } from "../../settings/model/settings-store";
import { useWorkspacesStore } from "../../workspace/model/workspaces-store";
import { api } from "../../../shared/api/client";
import { useRouterStore } from "../../../shared/router/hash-router";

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
  return spaces.some((space) => space.id === project?.spaceId) ? project!.spaceId! : "";
}

export const useSpaces = () => useSettingsStore((s) => s.settings.spaces);

export function useActiveSpace() {
  const spaces = useSpaces();
  const selected = useSpaceState((s) => s.selected);
  return spaces.find((space) => space.id === selected);
}

export function activeSpaceId() {
  const { selected } = useSpaceState.getState();
  return useSettingsStore.getState().settings.spaces.some((space) => space.id === selected) ? selected : "";
}

export const cliAccount = "cli";

export type HostedAccountList = { accounts: { id: string; provider: string }[]; active: Record<string, string> };

export function hasSpaceAccount(data: HostedAccountList | undefined, space: Space | undefined, provider: string) {
  const id = space?.accounts?.[provider];
  return !!id && (id === cliAccount || !!data?.accounts.some((account) => account.id === id && account.provider === provider));
}

export function spaceAccount(data: HostedAccountList | undefined, space: Space | undefined, provider: string) {
  const id = hasSpaceAccount(data, space, provider) ? space!.accounts![provider] : data?.active[provider];
  return !id || id === cliAccount ? "" : id;
}

export async function saveSpaces(spaces: Space[]) {
  await api("settings/set", { patch: { spaces } });
  await useSettingsStore.getState().loadSettings();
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
  const projects = useProjectsStore.getState().byId;
  return (projectId?: string) => !!active && !!projectId && !!projects[projectId] && projects[projectId].spaceId !== active;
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
  if (follow && activeSpaceId() && activeSpaceId() !== id) showSpace(id);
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

export function selectSpace(id: string) {
  showSpace(id);
  const { route, navigate } = useRouterStore.getState();
  if (!id || (route.screen !== "workspaces" && route.screen !== "welcome")) return;
  const current = route.screen === "workspaces" ? route.workspaceId : route.homeWorkspaceId;
  if (current && workspaceSpaceId(current) === id) return;
  const { workspace, visited } = spaceWorkspace(id);
  if (!workspace) return;
  if (visited) navigate({ screen: "workspaces", workspaceId: workspace.id });
  else navigate({ screen: "welcome", homeWorkspaceId: workspace.id });
}

export function nextSpace() {
  const ids = ["", ...useSettingsStore.getState().settings.spaces.map((space) => space.id)];
  selectSpace(ids[(ids.indexOf(activeSpaceId()) + 1) % ids.length]);
}
