import { api } from "./client";
import type {
  Project,
  Workspace,
} from "../../entities/workspace/model/generated-workspace";

type ProjectPatch = Partial<
  Pick<
    Project,
    | "displayName"
    | "icon"
    | "badgeColor"
    | "agentTrust"
    | "projectGroupName"
    | "projectGroupId"
    | "spaceId"
    | "sortOrder"
    | "comparisonBaseRef"
    | "worktreeBaseRef"
    | "worktreeBasePath"
    | "localSetup"
    | "localArchive"
    | "commandSourcePolicy"
    | "setupAgentStartupPolicy"
    | "setupRunPolicy"
    | "branchPrefix"
    | "sparsePresets"
    | "sharedPaths"
  >
> & { keepLocalMainUpToDate?: boolean | null };
type WorkspacePatch = Partial<
  Pick<
    Workspace,
    | "displayName"
    | "comment"
    | "workspaceStatus"
    | "isPinned"
    | "isMuted"
    | "isUnread"
    | "comparisonBaseRef"
    | "manualOrder"
    | "linkedItems"
  >
>;

export const listProjects = (snapshotFor?: string) => api<Project[]>("projects/list",
  snapshotFor === undefined ? {} : { action: "snapshot", workspaceId: snapshotFor });
export const catalogRevision = () => api<string>("projects/revision");
export async function locateProject(id: string, path: string): Promise<Project> {
  const detail = await api<{ previousPath: string; project: Project }>("project/locate", { id, path });
  window.dispatchEvent(new CustomEvent("soviff-project-located", { detail }));
  return detail.project;
}
export const reorderProjects = (ids: string[]) => api<boolean>("projects/reorder", { ids });
export const addProject = (path: string, spaceId: string) =>
  api<Project>("project/add", { path, spaceId });
export const updateProject = (id: string, patch: ProjectPatch) =>
  api<Project>("project/update", { id, patch });
const foundWorktrees = (action: string, id: string, worktreePaths: string[] = []) =>
  api<Workspace[]>("project/worktrees", { action, id, worktreePaths });
export const hideWorkspaces = (ids: string[]) => api<boolean>("workspace/hide", { ids });
export const showFoundWorktrees = (id: string, paths: string[]) => foundWorktrees("show", id, paths);
export const hideFoundWorktrees = (id: string) => foundWorktrees("hide", id);
export const reviewFoundWorktrees = (id: string) => foundWorktrees("review", id);
export const removeProject = (id: string) =>
  api<boolean>("project/remove", { id });
export const workspaceSnapshot = (workspaceId?: string) =>
  api<Workspace[]>("workspaces/list", { action: "snapshot", workspaceId });
export const listWorkspaces = (projectId?: string) =>
  api<Workspace[]>("workspaces/list", { projectId });
export const updateWorkspace = (id: string, patch: WorkspacePatch) =>
  api<Workspace>("workspace/update", { id, patch });
export const sleepWorkspaces = (ids: string[]) =>
  api<boolean>("workspace/sleep", { ids });
export const wakeWorkspaces = (ids: string[]) =>
  api<boolean>("workspace/wake", { ids });

export type WorkspaceHooks = {
  hooks: {
    file?: string;
    warning?: string;
    setupAgentStartupPolicy?: string;
    issueCommand?: string;
    setup: string;
    defaultTabs: { command?: string }[] | null;
    hash: string;
  };
  trusted: boolean;
  policy: string;
  error: string;
};
export const projectHooks = (projectId: string, id?: string) =>
  api<WorkspaceHooks>("project/hooks/get", { projectId, id });
export const projectBranches = (projectId: string, query = "") =>
  api<string[]>("project/branches", { projectId, query });
export const createWorkspace = (body: {
  projectId: string;
  workspaceStatus?: string;
  name: string;
  source: { kind: string; value: string };
  baseRef: string;
  branchName: string;
  parentId: string;
  sparsePresetId: string;
  agent?: { provider: string; model?: string; permissionMode: string };
  note: string;
  runSetup: string;
}) => api<Workspace>("workspace/create", body);
export const trustSetup = (
  projectId: string,
  id: string,
  hash: string,
  always: boolean,
  decision: string,
) =>
  api<boolean>("project/hooks/trust", {
    projectId,
    id,
    hash,
    always,
    decision,
  });
