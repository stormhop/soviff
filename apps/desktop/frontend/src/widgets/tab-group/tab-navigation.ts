import { currentLayout, loadLayout, reopen, tabPreferences, useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import { useRouterStore } from "../../shared/router/hash-router";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { msg } from "../../shared/i18n/use-translate";
import { confirmAction } from "../../shared/ui/confirm-dialog";

export function watchLastTab(workspaceId: string) {
  return useTabsStore.subscribe((next, previous) => {
    if (!previous.tabsByWorktree[workspaceId]?.length || next.tabsByWorktree[workspaceId]?.length !== 0) return;
    if (previous.groupsByWorktree[workspaceId]?.some(group => !group.tabOrder.length)) return;
    const { route, navigate } = useRouterStore.getState();
    if (route.screen !== "workspaces" || route.workspaceId !== workspaceId) return;
    try {
      localStorage.removeItem("soviff.focusedTabId");
    } catch {}
    navigate({ screen: "welcome" }, { replace: true });
    useThreadsStore.getState().setActiveThreadId("");
    useWorkspaceStore.setState({ activeRepo: "", sourceBranch: "", taskSourceRepo: "" });
  });
}

export function workspaceToReopen() {
  const id = localStorage.getItem("soviff.focusedWorkspaceId");
  if (!id || !useTabsStore.getState().closed[id]?.length) return;
  const workspace = useWorkspacesStore.getState().byId[id];
  if (workspace && !workspace.isArchived) return id;
}

export async function reopenFromWelcome() {
  const workspaceId = workspaceToReopen();
  if (!workspaceId) return;
  try {
    await loadLayout(workspaceId);
  } catch (error) {
    useWorkspaceStore.getState().setToast(String(error));
    return;
  }
  const { route, navigate } = useRouterStore.getState();
  if (route.screen !== "welcome" || workspaceToReopen() !== workspaceId) return;
  const tabId = reopen(workspaceId);
  if (tabId) navigate({ screen: "workspaces", workspaceId, tabId }, { replace: true });
}

export function syncWorkspaceTab(workspaceId: string) {
  const layout = currentLayout(workspaceId);
  const { route, navigate } = useRouterStore.getState();
  if (!layout || route.screen !== "workspaces" || (route.workspaceId && route.workspaceId !== workspaceId)) return;
  const tabId = layout.groups.find((group) => group.id === layout.activeGroupId)?.activeTabId ?? undefined;
  try {
    localStorage.setItem("soviff.focusedWorkspaceId", workspaceId);
    localStorage.setItem("soviff.focusedTabId", tabId ?? "");
    const projectId = useWorkspacesStore.getState().byId[workspaceId]?.projectId;
    if (projectId && localStorage.getItem("soviff.projectWorkspace." + projectId) !== workspaceId)
      localStorage.setItem("soviff.projectWorkspace." + projectId, workspaceId);
  } catch {}
  if (route.workspaceId !== workspaceId || route.tabId !== tabId)
    navigate({ screen: "workspaces", workspaceId, tabId }, { replace: true });
}

export function confirmClosingPinnedTabs(tabs: Tab[]) {
  if (!tabPreferences().confirmPinned || !tabs.some((tab) => tab.isPinned)) return true;
  return confirmAction({ title: msg("Close pinned tabs?"), confirmLabel: msg("Close") });
}
