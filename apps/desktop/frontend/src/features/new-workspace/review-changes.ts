import { useProjectsStore } from "../../entities/project/model/projects-store";
import { activeSpaceId } from "../../entities/space/model/spaces";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { queryClient } from "../../shared/api/query-client";
import { diffFilesQuery } from "../../widgets/diff/file-section-query";
import { projectBranches, wakeWorkspaces } from "../../shared/api/workspaces";
import { msg } from "../../shared/i18n/use-translate";
import { useRouterStore } from "../../shared/router/hash-router";
import { openSidebarTab } from "../../widgets/right-sidebar/tabs";
import { comparisonRef } from "./linked-source";

export async function openReviewChanges(id: string, target?: string, replace = false) {
  const router = useRouterStore.getState();
  const space = activeSpaceId();
  const workspace = useWorkspacesStore.getState().byId[id];
  const project = workspace && useProjectsStore.getState().byId[workspace.projectId];
  if (
    !workspace ||
    workspace.hiddenAt ||
    workspace.isArchived ||
    workspace.pathUnavailable ||
    !project ||
    project.hiddenAt ||
    project.pathUnavailable ||
    (space && project.spaceId !== space)
  ) {
    throw new Error(msg("Workspace is unavailable"));
  }
  if (workspace.isSleeping) await wakeWorkspaces([id]);
  const refs = target ? await projectBranches(project.id, target) : [];
  const base = comparisonRef(refs, target);
  const changed = async (entity: string) => {
    const files = await queryClient.fetchQuery({ ...diffFilesQuery(id, entity), staleTime: 0 });
    return !!files?.length;
  };
  const branch = base && "diff:branch:" + base;
  const entity = branch && (await changed(branch)) ? branch : (await changed("diff:working")) ? "diff:working" : "";
  if (space !== activeSpaceId() || router.route !== useRouterStore.getState().route) return;
  if (!entity) {
    await openSidebarTab(id, "git-graph", "graph", msg("Git Graph"), false, false, undefined, false, replace);
    return;
  }
  await openSidebarTab(
    id,
    "diff",
    entity,
    entity === branch ? msg("Branch changes") : msg("Working changes"),
    false,
    false,
    undefined,
    false,
    replace,
  );
}

export function reviewNavigationError(error: unknown) {
  useWorkspaceStore.getState().setToast(error instanceof Error ? error.message : String(error));
}
