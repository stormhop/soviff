import { useMemo } from "react";
import { useProjectsStore } from "../../project/model/projects-store";
import { projectSpaceId, useActiveSpace, useSpaces } from "../../space/model/spaces";
import type { Project, Workspace } from "../../workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../workspace/model/workspaces-store";

type Catalog = { projects: Record<string, Project>; workspaces: Record<string, Workspace> };

const catalog = (): Catalog => ({
  projects: useProjectsStore.getState().byId,
  workspaces: useWorkspacesStore.getState().byId,
});

export function taskOf(workspace: Workspace | undefined, projects = catalog().projects) {
  if (!workspace) return;
  const own = projects[workspace.projectId];
  if (own?.task) return own;
  const task = workspace.taskId ? projects[workspace.taskId] : undefined;
  return task?.task ? task : undefined;
}

export function taskMembers(taskId: string, workspaces = catalog().workspaces) {
  return Object.values(workspaces)
    .filter((workspace) => workspace.taskId === taskId && !workspace.hiddenAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export function taskFolder(taskId: string, workspaces = catalog().workspaces) {
  return Object.values(workspaces).find((workspace) => workspace.projectId === taskId && workspace.isMain);
}

export const isTaskFolder = (workspace: Workspace | undefined, projects = catalog().projects) =>
  !!workspace && !!projects[workspace.projectId]?.task;

export function useTask(workspaceId?: string) {
  const workspace = useWorkspacesStore((state) => (workspaceId ? state.byId[workspaceId] : undefined));
  return useProjectsStore((state) => taskOf(workspace, state.byId));
}

export function useTaskMembers(taskId?: string) {
  const workspaces = useWorkspacesStore((state) => state.byId);
  return useMemo(() => (taskId ? taskMembers(taskId, workspaces) : []), [taskId, workspaces]);
}

export function useSpaceTasks() {
  const projects = useProjectsStore((state) => state.byId);
  const spaces = useSpaces();
  const space = useActiveSpace();
  return useMemo(
    () =>
      Object.values(projects)
        .filter((project) => project.task && !project.hiddenAt && projectSpaceId(project, spaces) === space?.id)
        .sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.id.localeCompare(b.id)),
    [projects, spaces, space?.id],
  );
}

export type MemberState = "creating" | "waiting" | "failed" | "missing" | "ready";

export function memberState(workspace: Workspace): MemberState {
  if (workspace.setupState === "creating") return "creating";
  if (workspace.setupState === "failed") return "failed";
  if (workspace.pathUnavailable || workspace.prunable || workspace.isArchived) return "missing";
  if (workspace.setupState === "needs-trust") return "waiting";
  if (workspace.setupState === "setup" && !workspace.taskReady) return "creating";
  return "ready";
}

export const memberUsable = (workspace: Workspace) =>
  !!workspace.head && workspace.setupState !== "creating" && !workspace.isArchived && !workspace.prunable && !workspace.pathUnavailable;

export function localCheckoutState(workspace: Workspace, project?: Project) {
  const local = project?.localCheckout;
  if (!local || local.workspaceId !== workspace.id) return;
  return { ...local, stale: !!workspace.head && workspace.head !== local.commit };
}
