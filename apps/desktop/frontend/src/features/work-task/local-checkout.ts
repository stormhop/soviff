import { toast } from "sonner";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { msg } from "../../shared/i18n/use-translate";
import { invalidateRepoQueries } from "../../shared/api/query-client";
import { openLocally, previewLocal, returnLocally, taskError } from "../../shared/api/work-tasks";


function refresh(projectIds: string[]) {
  const projects = useProjectsStore.getState().byId;
  for (const id of projectIds) if (projects[id]) void invalidateRepoQueries(projects[id].path);
}

export async function openWorktreeLocally(workspaceId: string) {
  try {
    const [row] = await previewLocal([workspaceId]);
    await openLocally([workspaceId]);
    refresh([row.projectId]);
    toast(msg("The main folder now shows commit {{commit}}", { commit: row.commit.slice(0, 7) }), {
      description: row.uncommitted ? msg("Uncommitted changes stayed in the worktree.") : undefined,
    });
  } catch (error) {
    toast.error(msg("Could not open the worktree locally"), { description: taskError(error) });
  }
}

export async function returnMainFolders(projectIds: string[]) {
  try {
    await returnLocally(projectIds);
    refresh(projectIds);
  } catch (error) {
    toast.error(msg("Could not return the main folder"), { description: taskError(error) });
  }
}
