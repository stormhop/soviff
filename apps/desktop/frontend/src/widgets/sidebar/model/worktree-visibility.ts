import type { Event } from "../../../entities/session/model/generated";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { reduceWorkspaces } from "../../../entities/workspace/model/workspaces-store";
import { hideWorkspaces, showFoundWorktrees } from "../../../shared/api/workspaces";
import { msg } from "../../../shared/i18n/use-translate";

async function reloadChats(projectId: string) {
  const path = useProjectsStore.getState().byId[projectId]?.path;
  if (path) await useThreadsStore.getState().loadRepoThreads([path]);
}

export async function showWorktrees(projectId: string, paths: string[]) {
  const added = await showFoundWorktrees(projectId, paths);
  reduceWorkspaces(added.map((data) => ({ type: "workspace.created", data }) as Event));
  await reloadChats(projectId);
  return added;
}

export async function hideFromSoviff(workspaces: Workspace[]) {
  await hideWorkspaces(workspaces.map((w) => w.id));
  const projects = new Map<string, string[]>();
  for (const w of workspaces) projects.set(w.projectId, [...(projects.get(w.projectId) ?? []), w.path]);
  const store = useWorkspaceStore.getState();
  store.addUndoToast({
    id: "hidden-worktrees:" + workspaces.map((w) => w.id).join(","),
    compact: true,
    text: msg("Hidden from Soviff"),
    actionLabel: msg("Undo"),
    onAction: () => {
      void Promise.all([...projects].map(([id, paths]) => showWorktrees(id, paths))).catch((error) =>
        useWorkspaceStore.getState().setToast(error instanceof Error ? error.message : String(error)),
      );
    },
  });
  await Promise.all([...projects.keys()].map(reloadChats));
}
