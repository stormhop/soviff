import { currentLayout, tabPreferences } from "../../entities/workspace-layout/model/tabs-store";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import { useRouterStore } from "../../shared/router/hash-router";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { msg } from "../../shared/i18n/use-translate";
import { confirmAction } from "../../shared/ui/confirm-dialog";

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
