import { createContext, useCallback, useContext, useMemo } from "react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { projectSpaceId, useActiveSpace, useSpaces } from "../../entities/space/model/spaces";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { mergeWorkspaceBranch } from "../../features/new-workspace/linked-source";
import type { Task } from "./data";

export type AttachedWorkspaceInfo = { id: string; label: string };

export const TaskSpace = createContext<string | undefined>(undefined);

export function useTaskWorkspaces() {
  const active = useActiveSpace();
  const spaces = useSpaces();
  const spaceId = useContext(TaskSpace) ?? active?.id;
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
          (!spaceId || spaceId === projectSpaceId(project, spaces))
        );
      }),
    [projects, workspaces, spaceId, spaces],
  );
}

export function useAttachedWorkspace() {
  const workspaces = useTaskWorkspaces();
  const projects = useProjectsStore((s) => s.byId);
  return useCallback((task: Task) => {
    const review = task.kind === "MR" || task.kind === "PR";
    if (review && (!task.projectId || projects[task.projectId]?.pathUnavailable)) return null;
    const branch = review ? mergeWorkspaceBranch(task) : task.branch?.toLowerCase();
    const url = task.url?.toLowerCase();
    const match = workspaces.find((ws) => {
      if (task.projectId && ws.projectId !== task.projectId) return false;
      if (review) {
        if (ws.pathUnavailable) return false;
        if (branch) return ws.branch === branch;
      } else if (task.projectId && branch && ws.branch?.toLowerCase() === branch) return true;
      return !!url && (ws.review?.url.toLowerCase() === url || ws.linkedItems?.some((link) => link.url?.toLowerCase() === url));
    });
    return match ? { id: match.id, label: match.displayName || match.branch || match.path } : null;
  }, [projects, workspaces]);
}
