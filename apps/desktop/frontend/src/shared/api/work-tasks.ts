import { api } from "./client";
import { msg } from "../i18n/use-translate";
import type { Attachment, Thread } from "../../entities/session/model/types";
import type { Project } from "../../entities/workspace/model/generated-workspace";

export type TaskMember = { projectId?: string; workspaceId?: string; baseRef?: string; branchName?: string };
export type TaskIssue = NonNullable<Thread["issue"]>;
export type TaskPlanMember = { projectId: string; base: string; branch: string; error?: string };
export type TaskPlan = { branch: string; folder: string; members: TaskPlanMember[] };
export type TaskBranchList = { branches: string[]; default: string; error?: string };
export type CreatedTask = { project: Project; workspaceId: string; thread: Thread; members: string[]; queued: boolean };
export type NearbyRepository = { name: string; path: string };
export type RemoteRepository = { name: string; url: string; provider: string };
export type TaskRepositories = { nearby: NearbyRepository[]; remote: RemoteRepository[]; error?: string };
export type LocalPreview = {
  workspaceId: string;
  projectId: string;
  branch: string;
  commit: string;
  current: string;
  changes: string[];
  uncommitted: number;
  reason?: string;
};
export type BranchAction = "keep" | "take" | "drop";

export type TaskRequest = {
  name: string;
  branchName: string;
  spaceId?: string;
  members: TaskMember[];
  prompt: string;
  issue?: TaskIssue;
  attachments?: Attachment[];
  draft?: boolean;
  agent?: { provider: string; model?: string; permissionMode?: string };
  settings?: Record<string, unknown>;
};

export const previewTask = (request: Omit<TaskRequest, "attachments" | "agent">, signal?: AbortSignal) =>
  api<TaskPlan>("task/preview", request, signal);
export const taskBranches = (projectId: string, refresh: boolean, signal?: AbortSignal) =>
  api<TaskBranchList>("task/branches", { projectId, refresh }, signal);
export type TaskMemberStatus = { files: number; commits: number; pushed: boolean };
export const taskStatus = (ids: string[], signal?: AbortSignal) =>
  api<Record<string, TaskMemberStatus>>("task/status", { ids }, signal);
export const createTask = (request: TaskRequest) => api<CreatedTask>("task/create", request);
export const addTaskMembers = (id: string, branchName: string, members: TaskMember[]) =>
  api<string[]>("task/add", { id, branchName, members });
export const detachTaskMember = (id: string, workspaceId: string) => api<boolean>("task/detach", { id, ids: [workspaceId] });
export const deleteTask = (request: {
  id: string;
  ids: string[];
  lossToken?: string;
  forceRemoval?: boolean;
  branchAction?: BranchAction;
}) => api<{ kept?: string[]; failure?: string }>("task/delete", request);
export const restoreTask = (id: string, ids: string[]) => api<Project>("task/restore", { id, ids });
export const startTaskChat = (id: string) => api<boolean>("task/start", { id });
export const taskRepositories = (spaceId: string, query: string, signal?: AbortSignal) =>
  api<TaskRepositories>("task/repositories", { spaceId, query }, signal);
export const connectRepository = (spaceId: string, target: { path?: string; text?: string }) =>
  api<Project>("task/connect", { spaceId, ...target });
export const previewLocal = (ids: string[], signal?: AbortSignal) =>
  api<LocalPreview[]>("workspace/local/preview", { ids }, signal);
export const openLocally = (ids: string[]) => api<boolean>("workspace/local/open", { ids });
export const returnLocally = (projectIds: string[]) => api<boolean>("workspace/local/return", { projectIds });

export const taskError = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split(": ").map((part) => msg(part)).join(": ");
