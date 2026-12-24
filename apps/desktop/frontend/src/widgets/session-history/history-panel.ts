import { create } from "zustand";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { showRightPanel } from "../../entities/workspace/model/workspace-actions";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { underlyingRoute, useRouterStore } from "../../shared/router/hash-router";
import { openWorkspace } from "../sidebar/ui/WorkspaceMenu";

const scopeKey = "soviff.history.scope";
const savedScopes = ["workspace", "project", "space", "all"];

function readScope() {
  try {
    const saved = localStorage.getItem(scopeKey) ?? "";
    if (savedScopes.includes(saved)) return saved;
  } catch {}
  return "project";
}

export const useHistoryPanel = create<{ scope: string; query: string; project?: string }>(() => ({
  scope: readScope(),
  query: "",
}));

export function setHistoryScope(scope: string) {
  useHistoryPanel.setState({ scope });
  if (!savedScopes.includes(scope)) return;
  try {
    localStorage.setItem(scopeKey, scope);
  } catch {}
}

export function setHistoryQuery(query: string) {
  useHistoryPanel.setState({ query });
}

export function followHistoryProject(project: string) {
  const state = useHistoryPanel.getState();
  if (state.project === project) return;
  const leaving = state.project !== undefined && state.scope.startsWith("project:");
  useHistoryPanel.setState({ project, scope: leaving ? "project" : state.scope });
}

export function usableWorkspace(workspace: Workspace) {
  return !workspace.isArchived && !workspace.isSleeping && !workspace.prunable &&
    !workspace.pathUnavailable && !workspace.archivedCheckout && workspace.setupState !== "creating";
}

function historyWorkspace(projectId?: string) {
  const all = Object.values(useWorkspacesStore.getState().byId).filter(usableWorkspace);
  const own = all.filter((workspace) => workspace.projectId === projectId);
  return own.find((workspace) => workspace.isMain) ??
    (own.length ? own : all).sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))[0];
}

export function openHistory({ projectId, query = "" }: { projectId?: string; query?: string } = {}) {
  const route = underlyingRoute(useRouterStore.getState());
  const byId = useWorkspacesStore.getState().byId;
  const current = route.screen === "workspaces" && route.workspaceId ? byId[route.workspaceId] : undefined;
  const target = current ?? historyWorkspace(projectId);
  if (!target) return;
  const scope = !projectId ? "all" : projectId === target.projectId ? "project" : "project:" + projectId;
  useHistoryPanel.setState({ scope, query, project: undefined });
  if (!current) openWorkspace(target.id);
  showRightPanel("History");
}
