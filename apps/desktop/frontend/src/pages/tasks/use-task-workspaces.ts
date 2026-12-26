import { useMemo } from "react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useActiveSpace } from "../../entities/space/model/spaces";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";

export function useTaskWorkspaces() {
  const space = useActiveSpace();
  const projects = useProjectsStore((s) => s.byId);
  const workspaces = useWorkspacesStore((s) => s.byId);
  return useMemo(
    () =>
      Object.values(workspaces).filter((workspace) => {
        const project = projects[workspace.projectId];
        return (
          project &&
          !project.hiddenAt &&
          !workspace.hiddenAt &&
          !workspace.isArchived &&
          (!space || space.id === project.spaceId)
        );
      }),
    [projects, workspaces, space],
  );
}
