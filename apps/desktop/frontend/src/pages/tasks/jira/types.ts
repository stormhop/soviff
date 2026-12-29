export type JiraAuthType = "cloud" | "server";

export type JiraSiteSummary = {
  id: string;
  siteUrl: string;
  email: string;
  displayName: string;
  accountId: string;
  authType?: JiraAuthType;
  apiBaseUrl?: string;
};

export type JiraConnectionStatus = {
  connected: boolean;
  sites: JiraSiteSummary[];
  activeSiteId?: string;
};

export type JiraProject = {
  id: string;
  key: string;
  name: string;
  siteId?: string;
  siteName?: string;
};

export type JiraSavedFilter = {
  id: string;
  name: string;
  jql?: string;
  description?: string;
  favourite?: boolean;
};

export type JiraIssueType = {
  id: string;
  name: string;
  description?: string;
  iconUrl?: string;
  subtask?: boolean;
};

export type JiraCreateFieldAllowedValue = {
  id?: string;
  value?: string;
  name?: string;
};

export type JiraCreateField = {
  key: string;
  name: string;
  required: boolean;
  schema?: {
    type?: string;
    items?: string;
    custom?: string;
    system?: string;
  };
  allowedValues?: JiraCreateFieldAllowedValue[];
};

export type JiraUser = {
  accountId: string;
  displayName: string;
  email?: string;
  avatarUrl?: string;
};

export type JiraAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
};

export type JiraPriority = {
  id: string;
  name: string;
  iconUrl?: string;
};

export type JiraStatus = {
  id: string;
  name: string;
  categoryKey: string;
  categoryName: string;
  colorName?: string;
};

export type JiraBoardColumn = {
  name: string;
  statusIds: string[];
};

export type JiraProjectStatusOrder = {
 rank?:number;
  statusIdsByColumn: string[][];
  columns?: JiraBoardColumn[];
};

export type JiraTransition = {
  id: string;
  name: string;
  to: JiraStatus;
  fields?: JiraCreateField[];
};

export type JiraParentRef = {
  key: string;
  title: string;
  issueTypeName?: string;
};

export type JiraIssue = {
  id: string;
  key: string;
  siteId?: string;
  siteName?: string;
  title: string;
  description?: string;
  url: string;
  project: JiraProject;
  issueType: JiraIssueType;
  status: JiraStatus;
  labels: string[];
  assignee?: JiraUser;
  reporter?: JiraUser;
  priority?: JiraPriority;
  parent?: JiraParentRef;
  sprint?: string;
  storyPoints?: number;
  epic?: JiraParentRef;
  components?: string[];
  fixVersions?: string[];
  affectsVersions?: string[];
  resolution?: string;
  watchers?: number;
  flagged?: boolean;
  statusSince?: string;
  timeSpentSeconds?: number;
  originalEstimateSeconds?: number;
  remainingEstimateSeconds?: number;
  updatedAt: string;
  createdAt: string;
  attachments?: JiraAttachment[];
};

export type JiraComment = {
  id: string;
  body: string;
  createdAt: string;
  updatedAt?: string;
  user?: JiraUser;
};

export type JiraIssueFilter = "assigned" | "reported" | "all" | "done";

export type JiraViewMode = "list" | "board" | "time";

export type JiraBoardFilter = { id: string; name: string; jql: string };

export type JiraBoardConfig = {
  id: number;
  name: string;
  type: string;
  rank?: number;
  columns: JiraBoardColumn[];
  quickFilters: JiraBoardFilter[];
  laneStrategy: string;
  lanes: JiraBoardFilter[];
  subQuery?: string;
};

export type JiraBoardScope = {
  board: number;
  sprint: number;
  type: string;
  subQuery?: string;
  columns: JiraBoardColumn[];
  filters: string[];
  query: string;
  lanes: JiraBoardFilter[];
};

export type JiraBoardIssues = {
  issues: JiraIssue[];
  total: number;
  laneByKey?: Record<string, string>;
};

export type JiraIssueRef = { key: string; title: string; type?: string };

export type JiraWorklog = {
  id: string;
  key: string;
  title: string;
  date: string;
  started: string;
  seconds: number;
  comment?: string;
};

export type JiraWorklogPeriod = { worklogs: JiraWorklog[]; hoursPerDay: number };

export type JiraWorklogChange = {
  id?: string;
  fromKey?: string;
  key: string;
  dates: string[];
  started?: string;
  seconds: number;
  comment: string;
  remaining?: number;
};

export type JiraWorklogResult = { ok: boolean; saved: string[]; error?: string; moved?: string };

export type JiraChatTime = { siteId: string; key: string; title: string; date: string; seconds: number };

export type JiraSortColumn =
  | "key"
  | "title"
  | "status"
  | "priority"
  | "assignee"
  | "updated";

export type JiraSortDirection = "asc" | "desc";

export type JiraIssueUpdate = {
  expectedDescription?: string;
  fields?: Record<string, unknown>;
  fieldOperations?: Record<string, { add?: unknown[]; remove?: unknown[] }>;
  labelOperations?: { add?: string[]; remove?: string[] };
  title?: string;
  description?: string;
  labels?: string[];
  assigneeAccountId?: string;
  clearAssignee?: boolean;
  priorityId?: string;
  clearPriority?: boolean;
  transitionId?: string;
  transitionFields?: Record<string, unknown>;
  transitionComment?: string;
};

export type JiraCreateIssueArgs = {
  siteId?: string;
  projectId: string;
  issueTypeId: string;
  title: string;
  description?: string;
  priorityId?: string;
  assigneeAccountId?: string;
  labels?: string[];
  customFields?: Record<string, unknown>;
  userFieldKeys?: string[];
};

export type JiraCreateIssueResult = {
  ok: boolean;
  id?: string;
  key?: string;
  url?: string;
  error?: string;
};

export type JiraMutationResult = {
  ok: boolean;
  error?: string;
};

export type JiraCommentResult = {
  ok: boolean;
  id?: string;
  comment?: JiraComment;
  error?: string;
};
