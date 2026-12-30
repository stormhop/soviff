import { api } from "../../../shared/api/client";
import type {
  JiraBoardConfig,
  JiraBoardIssues,
  JiraBoardScope,
  JiraChatTime,
  JiraIssueRef,
  JiraWorklog,
  JiraWorklogChange,
  JiraWorklogPeriod,
  JiraWorklogResult,
  JiraComment,
  JiraCommentResult,
  JiraConnectionStatus,
  JiraAttachment,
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

export function jiraAttachmentURL(siteId: string | undefined, key: string, id: string) {
  return "/api/jira/attachment?" + new URLSearchParams({ siteId: siteId ?? "", key, id }).toString();
}

export function jiraAttachmentSource(name: string, siteId: string | undefined, key: string, attachments: readonly JiraAttachment[]) {
  if (!siteId) return undefined;
  const [id, rawName] = name.includes("/") ? name.split("/", 2) : ["", name];
  let filename: string;
  let attachmentId: string;
  try {
    filename = decodeURIComponent(rawName);
    attachmentId = id ? decodeURIComponent(id) : "";
  } catch {
    return undefined;
  }
  const attachment = id
    ? attachments.find((item) => item.id === attachmentId && item.filename === filename)
    : attachments.find((item) => item.filename === filename);
  return attachment ? jiraAttachmentURL(siteId, key, attachment.id) : undefined;
}

type Option = { id: number; name: string; type?: string; state?: string };
export const jiraApi = {
  preview: (siteId: string | undefined, body: string, signal?: AbortSignal) => jiraCall<string>("jira/preview", { siteId, body }, signal),
  editFields: (issue: JiraIssue, signal?: AbortSignal) =>
    jiraCall<Record<string, import("./JiraFields").Field>>(
      "jira/edit-fields",
      { key: issue.key, siteId: issue.siteId },
      signal,
    ),
  boards: (siteId: string, name: string, signal?: AbortSignal) =>
    jiraCall<Option[]>("jira/boards", { siteId, name }, signal),
  boardConfig: (siteId: string, boardId: number, signal?: AbortSignal) =>
    jiraCall<JiraBoardConfig>("jira/board/config", { siteId, boardId }, signal),
  boardIssues: (siteId: string, scope: JiraBoardScope, signal?: AbortSignal) =>
    jiraCall<JiraBoardIssues>("jira/board/issues", { siteId, scope }, signal),
  boardTotals: (siteId: string, scope: JiraBoardScope, signal?: AbortSignal) =>
    jiraCall<number[]>("jira/board/totals", { siteId, scope }, signal),
  boardTimes: (siteId: string, boardId: number, signal?: AbortSignal) =>
    jiraCall<Record<string, string>>("jira/board/times", { siteId, boardId }, signal),
  myself: (siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraUser>("jira/myself", { siteId: siteId ?? "" }, signal),
  pick: (siteId: string, query: string, signal?: AbortSignal) =>
    jiraCall<JiraIssueRef[]>("jira/pick", { siteId, query }, signal),
  worklogs: (siteId: string, from: string, to: string, signal?: AbortSignal) =>
    jiraCall<JiraWorklogPeriod>("jira/worklogs", { siteId, from, to }, signal),
  issueWorklogs: (siteId: string, key: string, signal?: AbortSignal) =>
    jiraCall<JiraWorklog[]>("jira/issue-worklogs", { siteId, key }, signal),
  saveWorklog: (siteId: string, worklog: JiraWorklogChange) =>
    jiraCall<JiraWorklogResult>("jira/worklog/save", { siteId, worklog }),
  deleteWorklog: (siteId: string, key: string, id: string) =>
    jiraCall<boolean>("jira/worklog/delete", { siteId, worklog: { key, id } }),
  chatTime: (from: string, to: string, signal?: AbortSignal) =>
    jiraCall<JiraChatTime[]>("jira/chat-time", { from, to }, signal),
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

  creatableProjects: (siteId: string, signal?: AbortSignal) =>
    jiraCall<string[]>("jira/create-projects", { siteId }, signal),

  listCreateFields: (projectId: string, issueTypeId: string, siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraCreateField[]>(
      "jira/create-fields",
      { projectId, issueTypeId, siteId: siteId ?? "" },
      signal,
    ),

  getProjectStatusOrder: (projectKey: string, siteId?: string, signal?: AbortSignal) =>
    jiraCall<JiraProjectStatusOrder>(
      "jira/status-order",
      { projectKey, siteId: siteId ?? "" },
      signal,
    ),
};
