import { api } from "../../../shared/api/client";
import type {
  JiraComment,
  JiraCommentResult,
  JiraConnectionStatus,
  JiraCreateField,
  JiraCreateIssueArgs,
  JiraCreateIssueResult,
  JiraIssue,
  JiraIssueFilter,
  JiraIssueType,
  JiraIssueUpdate,
  JiraMutationResult,
  JiraPriority,
  JiraProject,
  JiraProjectStatusOrder,
  JiraSavedFilter,
  JiraTransition,
  JiraUser,
} from "./types";

function jiraCall<T>(route: string, payload: Record<string, unknown>, signal?: AbortSignal) {
  return api<T>(route, { jira: payload }, signal);
}

type Option = { id: number; name: string; type?: string; state?: string };
export const jiraApi = {
  editFields: (issue: JiraIssue, signal?: AbortSignal) =>
    jiraCall<Record<string, import("./JiraFields").Field>>(
      "jira/edit-fields",
      { key: issue.key, siteId: issue.siteId },
      signal,
    ),
  boards: (siteId: string, projectKey: string, signal: AbortSignal) =>
    jiraCall<Option[]>("jira/boards", { siteId, projectKey }, signal),
  sprints: (siteId: string, boardId: number, signal: AbortSignal) =>
    jiraCall<Option[]>("jira/sprints", { siteId, boardId }, signal),
  rank: (issue: JiraIssue, rank: number, before?: string, after?: string) =>
    jiraCall<boolean>("jira/rank", { key: issue.key, siteId: issue.siteId, rank, before, after }),
  status: (signal?: AbortSignal) => api<JiraConnectionStatus>("integrations/jira/status", {}, signal),

  listProjects: (siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraProject[]>("jira/projects", { siteId: siteId ?? "" }, signal),

  listFavouriteFilters: (siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraSavedFilter[]>("jira/filters", { siteId: siteId ?? "" }, signal),

  listIssues: (
    params: {
      siteId?: string;
      projectKey?: string;
      filter: JiraIssueFilter;
      filterId?: string;
      query?: string;
      statuses?: string[];
      currentSprint?: boolean;
      cursors: Record<string,string>;
      boardId?: number;
      sprintId?: number;
      blocked?: boolean;
    },
    signal?: AbortSignal,
  ) => jiraCall<JiraIssue[] | {issues: JiraIssue[]; next: Record<string,string>}>("jira/issues", params, signal),

  getIssue: (key: string, siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraIssue>("jira/issue", { key, siteId: siteId ?? "" }, signal),

  listTransitions: (key: string, siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraTransition[]>("jira/transitions", { key, siteId: siteId ?? "" }, signal),

  listComments: (key: string, siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraComment[]>("jira/comments", { key, siteId: siteId ?? "" }, signal),

  addComment: (key: string, body: string, siteId?: string) =>
    jiraCall<JiraCommentResult>("jira/comment/add", { key, body, siteId: siteId ?? "" }),

  updateIssue: (key: string, update: JiraIssueUpdate, siteId?: string) =>
    jiraCall<JiraMutationResult>("jira/update", { key, update, siteId: siteId ?? "" }),

  createIssue: (create: JiraCreateIssueArgs) =>
    jiraCall<JiraCreateIssueResult>("jira/create", { siteId: create.siteId ?? "", create }),

  listPriorities: (siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraPriority[]>("jira/priorities", { siteId: siteId ?? "" }, signal),

  listAssignableUsers: (projectKey?: string, query?: string, siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraUser[]>(
      "jira/users",
      { projectKey: projectKey ?? "", query: query ?? "", siteId: siteId ?? "" },
      signal,
    ),

  listIssueTypes: (projectId: string, siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraIssueType[]>("jira/issue-types", { projectId, siteId: siteId ?? "" }, signal),

  listCreateFields: (projectId: string, issueTypeId: string, siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraCreateField[]>(
      "jira/create-fields",
      { projectId, issueTypeId, siteId: siteId ?? "" },
      signal,
    ),

  getProjectStatusOrder: (projectKey: string, siteId?: string, signal?: AbortSignal, boardId?: number) =>
    jiraCall<JiraProjectStatusOrder>(
      "jira/status-order",
      { projectKey, boardId, siteId: siteId ?? "" },
      signal,
    ),
};
