import { useRouterStore } from "../../shared/router/hash-router";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
export function useStatusWorkspace() {
  const route = useRouterStore((s) => s.route);
  const repo = useWorkspaceStore((s) => s.activeRepo);
  return useWorkspacesStore(
    (s) =>
      (route.screen === "workspaces" && route.workspaceId) ||
      Object.values(s.byId).find((w) => w.path === repo)?.id ||
      "",
  );
}
