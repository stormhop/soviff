import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { updateProject } from "../../../shared/api/workspaces";
import { msg } from "../../../shared/i18n/use-translate";

export type ProjectGroup = { id: string; name: string };

export function projectGroups(projects: Project[]) {
  return new Map(
    projects.flatMap((p) =>
      p.projectGroupId ? [[p.projectGroupId, p.projectGroupName || p.displayName] as const] : [],
    ),
  );
}

export const groupMembers = (id: string) =>
  Object.values(useProjectsStore.getState().byId).filter((project) => project.projectGroupId === id);

export async function saveGroup({ id, name }: ProjectGroup, memberIds: ReadonlySet<string>) {
  const changes = Object.values(useProjectsStore.getState().byId).flatMap((project) => {
    if (memberIds.has(project.id))
      return project.projectGroupId === id && project.projectGroupName === name
        ? [] : [{ id: project.id, patch: { projectGroupId: id, projectGroupName: name } }];
    return project.projectGroupId === id ? [{ id: project.id, patch: { projectGroupId: "", projectGroupName: "" } }] : [];
  });
  for (const change of changes) await updateProject(change.id, change.patch);
}

export async function moveGroupToSpace(id: string, spaceId: string) {
  for (const project of groupMembers(id))
    if ((project.spaceId ?? "") !== spaceId) await updateProject(project.id, { spaceId });
}

export async function ungroupProjects(group: ProjectGroup) {
  const ids = groupMembers(group.id).map((project) => project.id);
  await saveGroup(group, new Set());
  const store = useWorkspaceStore.getState();
  store.addUndoToast({
    id: "ungrouped:" + group.id,
    compact: true,
    text: msg("Group removed, projects kept"),
    actionLabel: msg("Undo"),
    onAction: () => {
      void saveGroup(group, new Set(ids)).catch((error) =>
        useWorkspaceStore.getState().setToast(error instanceof Error ? error.message : String(error)));
    },
  });
}
