

export interface FoundWorktree {
  path: string;
  branch?: string;
  hidden?: boolean;
}
export interface WorkTask {
  branch?: string;
  baseRef?: string;
  issueSite?: string;
  issueKey?: string;
  issueUrl?: string;
  threadId?: string;
  ownsFolder?: boolean;
}
export interface LocalCheckout {
  workspaceId: string;
  branch: string;
  commit: string;
  previousBranch?: string;
  previousHead: string;
}
export interface Project {
  task?: WorkTask;
  localCheckout?: LocalCheckout;
  foundWorktrees?: FoundWorktree[];
  pathUnavailable?: boolean;
  agentTrust?: string;
  localSetup?: string;
  localArchive?: string;
  commandSourcePolicy?: string;
  setupAgentStartupPolicy?: string;
  setupRunPolicy?: string;
  trustedSetupHash?: string;
  trustedArchiveHash?: string;
  sharedPaths?: string[];
  branchPrefix?: string;
  sparsePresets?: { [key: string]: string[]};
  keepLocalMainUpToDate?: boolean;
  id: string;
  path: string;
  kind: string;
  displayName: string;
  badgeColor: string;
  icon?: ProjectIcon;
  comparisonBaseRef?: string;
  worktreeBaseRef?: string;
  worktreeBasePath?: string;
  gitUsername?: string;
  projectGroupName?: string;
  projectGroupId?: string;
  spaceId?: string;
  sortOrder: number;
  hiddenAt?: string;
  addedAt: string;
}
export interface WorkspaceTab {
  title?: string;
  command?: string;
  color?: string;
}
export interface CheckSummary {
  passed: number;
  failed: number;
  pending: number;
}
export interface HostedReview {
  failureId?: string;
  provider: string;
  number: number;
  state: string;
  isDraft: boolean;
  url: string;
  checks: CheckSummary;
}
export interface Workspace {
  taskId?: string;
  taskReady?: boolean;
  hiddenAt?: string;
  pathUnavailable?: boolean;
  reviewOverride?: number;
  review?: HostedReview;
  setupPrepared?: boolean;
  setupDecision?: string;
  setupLog?: string;
  setupWarnings?: string[];
  setupHash?: string;
  defaultTabs?: WorkspaceTab[];
  startupModel?: string;
  permissionMode?: string;
  startupThreadId?: string;
  prunable?: boolean;
  archivedCheckout?: ArchivedCheckout;
  id: string;
  projectId: string;
  kind: string;
  path: string;
  branch?: string;
  head?: string;
  baseRef?: string;
  comparisonBaseRef?: string;
  isMain: boolean;
  displayName: string;
  displayNameIsPinned?: boolean;
  comment: string;
  workspaceStatus?: string;
  parentId?: string;
  linkedItems?: WorkspaceAttachment[];
  isArchived: boolean;
  isSleeping: boolean;
  isUnread: boolean;
  isPinned: boolean;
  isMuted: boolean;
  sortOrder: number;
  manualOrder?: number;
  lastOpenedAt?: string;
  lastActivityAt: string;
  createdAt: string;
  creationSource?: string;
  createdWithAgent?: string;
  preserveBranchOnDelete?: boolean;
  branchNameIsUserChosen?: boolean;
  sparseDirectories?: string[];
  setupState?: string;
  setupError?: string;
  added: number;
  deleted: number;
  status: string;
}
export interface WorkspaceAttachment {
  provider: string;
  type: string;
  number: number;
  identifier?: string;
  title?: string;
  url?: string;
}
export interface ArchivedCheckout {
  branch: string;
  archivedAt: string;
}
export interface ProjectIcon {
  type: string;
  name?: string;
  emoji?: string;
  text?: string;
  src?: string;
  source?: string;
  label?: string;
}
