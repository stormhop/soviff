import { msg } from "../../shared/i18n/use-translate";
import { removeProject } from "../../shared/api/workspaces";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import { dirtyWorkspaceFiles } from "./buffers";

const LISTED_FILES = 8;

export async function removeProjectSafely(project: Pick<Project, "id" | "displayName">, description: string) {
  const workspaceIds = new Set(useWorkspacesStore.getState().idsByProject[project.id] ?? []);
  if (!dirtyWorkspaceFiles(workspaceIds).length && !(await confirmAction({
    title: msg("Remove ") + project.displayName + "?",
    description,
    confirmLabel: msg("Remove project"),
    destructive: true,
  }))) return false;
  let discarded: string[] = [];
  for (;;) {
    const files = dirtyWorkspaceFiles(workspaceIds);
    if (files.every((path) => discarded.includes(path))) break;
    const choice = await confirmUnsaved(project, files);
    if (!choice) return false;
    if (choice === "save") await (await import("./document")).saveWorkspaceDocuments(workspaceIds);
    else discarded = files;
  }
  await removeProject(project.id);
  return true;
}

async function confirmUnsaved(project: Pick<Project, "displayName">, files: string[]): Promise<"save" | "discard" | undefined> {
  let save = false;
  const listed = files.slice(0, LISTED_FILES);
  if (files.length > listed.length) listed.push("…");
  if (!(await confirmAction({
    title: msg("Remove ") + project.displayName + "?",
    description: msg("These files have unsaved changes:") + "\n" + listed.join("\n"),
    confirmLabel: msg("Discard and remove"),
    destructive: true,
    alternative: { label: msg("Save and remove"), onConfirm: () => { save = true; } },
  }))) return;
  return save ? "save" : "discard";
}
