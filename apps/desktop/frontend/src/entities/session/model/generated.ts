

export interface Query {
  repo: string;
  mode: string;
  base: string;
  head: string;
  path: string;
}
export interface Commit {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  date: string;
}
export interface File {
  submodule?: boolean;
  path: string;
  status: string;
  previousPath?: string;
  added?: number;
  deleted?: number;
  binary?: boolean;
}
export interface Snapshot {
  repo: string;
  branch: string;
  head: string;
  base: string;
  target: string;
  files: File[];
  branches: string[];
}
export interface History {
  commits: Commit[];
  refs: string[];
}
export const LineKindContext = "context";
export const LineKindAdd = "add";
export const LineKindDelete = "delete";
export const LineKindMeta = "meta";
export const LineKindHunk = "hunk";
export type LineKind = typeof LineKindContext | typeof LineKindAdd | typeof LineKindDelete | typeof LineKindMeta | typeof LineKindHunk;
export interface Line {
  kind: LineKind;
  text: string;
  old: number;
  new: number;
}
export interface Diff {
  lines: Line[];
  metadata?: string[];
  hash: string;
  binary: boolean;
  canSelectHunks?: boolean;
  canEdit?: boolean;
  added: number;
  deleted: number;
}
export interface GitAction {
  expectedHead?: string;
  expectedIndex?: string;
  expectedBranch?: string;
  authorName: string;
  authorEmail: string;
  hash: string;
  hunkIndex?: number;
  message: string;
  amend?: boolean;
  remote: string;
  remoteURL: string;
  destination: string;
  expectedRemoteURLs: string[];
}
export interface LineEdit {
  start: number;
  end: number;
  fileHash: string;
  replacement?: string;
  stage: boolean;
  indexPreview: boolean;
  keepBlankLine: boolean;
}


export const GoalActive = "active";
export const GoalPaused = "paused";
export const GoalBlocked = "blocked";
export const GoalUsageLimited = "usageLimited";
export const GoalBudgetLimited = "budgetLimited";
export const GoalComplete = "complete";
export type Goal = typeof GoalActive | typeof GoalPaused | typeof GoalBlocked | typeof GoalUsageLimited | typeof GoalBudgetLimited | typeof GoalComplete;
export interface ThreadGoal {
  objective: string;
  status: string;
  tokensUsed?: number;
  timeUsedSeconds?: number;
}


export interface ReviewPreferences {
  draft: boolean;
  open: boolean;
  template: boolean;
  jiraCasing: string;
}
export interface TeamRole {
  provider: string;
  model: string;
  effort?: string;
}
export interface Team {
  id: string;
  version: number;
  name: string;
  coordinator: TeamRole;
  implementation: TeamRole;
  review?: TeamRole;
  finalReview?: boolean;
  adaptiveEffort?: boolean;
  maxParallel: number;
  readOnly?: boolean;
  separateWorktrees: boolean;
}
export type AppSettings = GlobalSettings;
export interface Space {
  id: string;
  name: string;
  color: string;
  icon: string;
  provider?: string;
  permissionMode?: string;
  notifications?: string;
  accounts?: { [key: string]: string};
  pausedAccounts?: { [key: string]: string};
  agentWrites?: { [key: string]: boolean};
  mutedEvents?: { [key: string]: boolean};
}
export const DefaultSpaceID = "default";
export interface OnboardingProgress {
  step: number;
  done: boolean;
  completed: number[];
}
export interface GlobalSettings {
  onboarding?: OnboardingProgress;
  pollClaudeUsage: boolean;
  hiddenStatusSegments: string[];
  headerProviders: string[];
  usageDetailed: boolean;
  usageRemaining: boolean;
  promptCacheTimerEnabled: boolean;
  promptCacheTtlMs: number;
  checkAgentCliUpdates: boolean;
  shareCodexHistory: boolean;
  terminalShellArgs: string;
  askBeforeClosingRunningTerminals: boolean;
  terminalLightTheme: string;
  terminalDarkTheme: string;
  terminalShell: string;
  terminalLimit: number;
  terminalScrollback: number;
  terminalFont: string;
  terminalSize: number;
  terminalWeight: string;
  terminalLineHeight: number;
  terminalCursor: string;
  terminalBlink: boolean;
  terminalGPU: boolean;
  terminalBoldBright: boolean;
  terminalMinimumContrast: number;
  terminalInlineImages: boolean;
  terminalLigatures: boolean;
  terminalOptionAlt: boolean;
  terminalCopySelect: boolean;
  terminalRightPaste: boolean;
  terminalFocusMouse: boolean;
  terminalClipboard: boolean;
  terminalTheme: string;
  terminalInactiveOpacity: number;
  terminalCursorOpacity: number;
  terminalDarkColors: string;
  terminalLightColors: string;
  teams: Team[];
  teamsVersion: number;
  defaultTeamId: string;
  orchestrationEnabled: boolean;
  maximumParallelWorkers: number;
  nestedWorkerMaxDepth: number;
  orchestrationAutoCloseWorkers: boolean;
  workersInheritPermissions: boolean;
  coordinatorApprovals: boolean;
  chatQueueFollowups: boolean;
  chatSendWithModifier: boolean;
  chatAutoContinue: boolean;
  skipCodexResetConfirmation: boolean;
  agentPermissionDefault: string;
  agentPermissionOverrides: { [key: string]: string};
  agentDefaultArgs: { [key: string]: string};
  disabledAgents: string[];
  chatWidth: string;
  generatedChatTitles: boolean;
  keepComputerAwake: string;
  agentWorkspaceTrustEnabled: boolean;
  shortcutOverrides: { [key: string]: string[][]};
  terminalShortcutPolicy: string;
  autoCleanup: boolean;
  deleteWorkspaceChats: boolean;
  alwaysForceDelete: boolean;
  cleanupInactiveDays: number;
  newWorkspaceAgent?: string;
  newWorkspaceMode?: string;
  workspaceDirectory?: string;
  defaultWorktreeName?: string;
  branchPrefix?: string;
  keepLocalMainUpToDate?: boolean;
  turnUndo: boolean;
  promptSuggestions: boolean;
  voiceMicrophone: string;
  voiceLanguage: string;
  voiceWords: string;
  automaticAgent: boolean;
  provider: string;
  retry: boolean;
  uiLanguage: string;
  themeMode: string;
  lightTheme: string;
  darkTheme: string;
  frameMode: string;
  gitFileDiffLayout: string;
  editorPreviewTabsEnabled: boolean;
  ctrlTabOrderMode: string;
  confirmClosePinnedTab: boolean;
  diffShowWhitespace: boolean;
  editorAutoSave: boolean;
  editorAutoSaveDelayMs: number;
  editorWordWrap: boolean;
  editorMinimap: boolean;
  editorFinalNewline: boolean;
  editorFont: string;
  editorSpellcheck: boolean;
  markdownView: string;
  collapseUnchanged: boolean;
  wrapLines: boolean;
  codeFontSize: number;
  uiFontSize: number;
  chatFontSize: number;
  hostedReview: ReviewPreferences;
  commitMessageRecipe: string;
  sourceControlGroupOrder: string;
  sourceControlCompareAgainstUpstream: boolean;
  pushAfter: boolean;
  notificationsEnabled: boolean;
  suppressWhileFocused: boolean;
  notifyBell: boolean;
  notifyChecks: boolean;
  notifyServices: boolean;
  terminalMiddleClickBehavior: string;
  chatLinkClickBehavior: string;
  notificationSound: string;
  notificationVolume: number;
  spaces: Space[];
  spacesVersion: number;
  notifyApproval: boolean;
  notifyDone: boolean;
  defaultEditor: string;
  permissions: PermissionSettings;
  mcpServers: MCPServer[];
}
export interface PermissionSettings {
  allowedTools: string[];
  disallowedTools: string[];
  rules: PermissionRule[];
}
export interface PermissionRule {
  pattern: string;
  tool: string;
  action: string;
  scope: string;
  project?: string;
  provider?: string;
  source?: string;
}
export interface MCPServer {
  name: string;
  transport?: string;
  command?: string;
  args?: string[];
  env?: { [key: string]: string};
  url?: string;
  headers?: { [key: string]: string};
  enabled: boolean;
}
export interface MenuCommand {
  id: string;
  title: string;
  menu: string;
  accelerator?: string;
  enabled: boolean;
}


export type ThreadStatus = string;
export const ThreadIdle: ThreadStatus = "idle";
export const ThreadStarting: ThreadStatus = "starting";
export const ThreadRunning: ThreadStatus = "running";
export const ThreadWaitingApproval: ThreadStatus = "waiting_approval";
export const ThreadPaused: ThreadStatus = "paused";
export const ThreadCompleted: ThreadStatus = "completed";
export const ThreadFailed: ThreadStatus = "failed";
export const ThreadStopped: ThreadStatus = "stopped";
export type ItemKind = string;
export const ItemUserMessage: ItemKind = "user_message";
export const ItemAssistantMessage: ItemKind = "assistant_message";
export const ItemReasoning: ItemKind = "reasoning";
export const ItemCommand: ItemKind = "command";
export const ItemFileChange: ItemKind = "file_change";
export const ItemRead: ItemKind = "read";
export const ItemSearch: ItemKind = "search";
export const ItemMCPTool: ItemKind = "mcp_tool";
export const ItemWeb: ItemKind = "web";
export const ItemPlan: ItemKind = "plan";
export const ItemApproval: ItemKind = "approval";
export const ItemError: ItemKind = "error";
export const ItemCheckpoint: ItemKind = "checkpoint";
export const ItemSubagent: ItemKind = "subagent";
export const ItemHandoff: ItemKind = "handoff";
export const ItemStatusNotice: ItemKind = "status";
export type ItemStatus = string;
export const ItemInProgress: ItemStatus = "in_progress";
export const ItemCompleted: ItemStatus = "completed";
export const ItemFailed: ItemStatus = "failed";
export const ItemDeclined: ItemStatus = "declined";
export type EventType = string;
export const EventWorkerClosed: EventType = "orchestration.worker.closed";
export const EventOrchestrationUpdated: EventType = "orchestration.updated";
export const EventActivityCreated: EventType = "activity.created";
export const EventActivityUpdated: EventType = "activity.updated";
export const EventProjectUpdated: EventType = "project.updated";
export const EventProjectRemoved: EventType = "project.removed";
export const EventWorkspaceCreated: EventType = "workspace.created";
export const EventWorkspaceUpdated: EventType = "workspace.updated";
export const EventWorkspaceRemoved: EventType = "workspace.removed";
export const EventThreadCreated: EventType = "thread.created";
export const EventThreadAttention: EventType = "thread.attention";
export const EventThreadUpdated: EventType = "thread.updated";
export const EventThreadStatus: EventType = "thread.status";
export const EventThreadDeleted: EventType = "thread.deleted";
export const EventTurnStarted: EventType = "turn.started";
export const EventTurnCompleted: EventType = "turn.completed";
export const EventItemStarted: EventType = "item.started";
export const EventItemDelta: EventType = "item.delta";
export const EventItemCompleted: EventType = "item.completed";
export const EventItemUpdated: EventType = "item.updated";
export const EventApprovalRequested: EventType = "approval.requested";
export const EventApprovalResolved: EventType = "approval.resolved";
export const EventUsageUpdated: EventType = "usage.updated";
export const EventQueueUpdated: EventType = "queue.updated";
export const EventCheckpointCreated: EventType = "checkpoint.created";
export const EventSettingsUpdated: EventType = "settings.updated";
export const EventAgentRuntimeUpdated: EventType = "agent.runtime.updated";
export const EventRepoChanged: EventType = "repo.changed";
export const EventPromptSuggestion: EventType = "prompt.suggestion";
export interface ProviderCapabilities {
  modes: string[];
  effort?: string[];
  approvals: boolean;
  interrupt: boolean;
  resume: boolean;
  streamText: boolean;
  usage: boolean;
  contextWindow: boolean;
  cost: boolean;
  plan: boolean;
  compact: boolean;
  images: boolean;
  rollback: boolean;
  goal: boolean;
}
export interface Attachment {
  kind: string;
  path?: string;
  label?: string;
  content?: string;
  mimeType?: string;
}
export interface TurnSettings {
  plan?: boolean;
  serviceTier?: string;
  mode?: string;
  effort?: string;
}
export const LongContextTokens = 272000;
export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  longInput?: number;
  longOutput?: number;
  longCached?: number;
  contextTokens?: number;
  contextWindow?: number;
  costUSD?: number;
  costKnown?: boolean;
}
export interface LinkedIssue {
  siteId?: string;
  key: string;
  title: string;
  url?: string;
  type?: string;
}
export interface Thread {
  team?: Team;
  teamRole?: string;
  teamParentId?: string;
  issue?: LinkedIssue;
  goal?: ThreadGoal;
  lastTurnEndedAt?: string;
  workspacePath?: string;
  workspaceId?: string;
  targetBranch?: string;
  outcome?: string;
  added?: number;
  deleted?: number;
  hasChanges?: boolean;
  lastCheckoutBranch?: string;
  id: string;
  repo: string;
  worktree?: string;
  branch?: string;
  baseCommit?: string;
  title: string;
  provider: string;
  model: string;
  status: ThreadStatus;
  settings: TurnSettings;
  usage: Usage;
  createdAt: string;
  updatedAt: string;
  notificationsMuted?: boolean;
  unread?: boolean;
  needsDecision?: boolean;
  archived?: boolean;
  queuePaused?: boolean;
  queuePauseReason?: string;
  usageLimitResetAt?: string;
  usageLimitWindow?: string;
  usageLimitAccount?: string;
  usageLimitAutoAt?: string;
  usageLimitCancelledTurnId?: string;
}
export interface Turn {
  id: string;
  threadId: string;
  index: number;
  status: string;
  startedAt: string;
  workingAt?: string;
  endedAt?: string;
  usage: Usage;
  checkpointBefore?: string;
  checkpointAfter?: string;
}
export interface Item {
  preview?: boolean;
  id: string;
  turnId: string;
  kind: ItemKind;
  status: ItemStatus;
  endedAs?: string;
  createdAt?: string;
  completedAt?: string;
  payload: unknown;
}
export interface Event {
  seq: number;
  threadId?: string;
  turnId?: string;
  itemId?: string;
  type: EventType;
  time: string;
  data?: unknown;
}
export interface ApprovalSubject {
  kind: string;
  text?: string;
  filePath?: string;
  url?: string;
}
export interface ApprovalOption {
  id: string;
  label: string;
  description?: string;
  preview?: string;
  intent?: string;
}
export interface StructuredQuestion {
  id: string;
  header?: string;
  question: string;
  multiSelect?: boolean;
  options?: ApprovalOption[];
  freeText?: boolean;
  multiline?: boolean;
  placeholder?: string;
  skippable?: boolean;
}
export interface QuestionAnswer {
  questionId: string;
  optionIds?: string[];
  other?: string;
}
export interface Approval {
  id: string;
  threadId: string;
  turnId: string;
  itemId: string;
  kind: string;
  tool?: string;
  displayName?: string;
  description?: string;
  decisionReason?: string;
  blockedPath?: string;
  personOnly?: boolean;
  subject?: ApprovalSubject;
  summary: string;
  command?: string;
  paths?: string[];
  options?: string[];
  structuredOptions?: ApprovalOption[];
  questions?: StructuredQuestion[];
  answers?: QuestionAnswer[];
  feedback?: string;
  resolvedBy?: string;
  agent?: string;
  agentItemId?: string;
  autoDecision?: string;
  rule?: PermissionRule;
  status: string;
  decision?: string;
  createdAt: string;
  resolvedAt?: string;
}
export const QueueWaiting = "waiting";
export const QueueReturned = "returned";
export const QueueSending = "sending";
export const UnconfirmedDelivery = "Soviff could not confirm that the agent received this message. Check the chat before sending it again.";
export interface QueuedMessage {
  id: string;
  threadId: string;
  prompt: string;
  provider?: string;
  model?: string;
  attachments?: Attachment[];
  settings?: TurnSettings;
  state?: string;
  returnError?: string;
  fromOrchestration?: boolean;
  fromSender?: string;
  createdAt: string;
}
export interface Checkpoint {
  workspaceId?: string;
  head?: string;
  branch?: string;
  indexTree?: string;
  files?: File[];
  id: string;
  threadId: string;
  turnId: string;
  phase: string;
  ref: string;
  commit: string;
  createdAt: string;
}
export interface ThreadSnapshot {
  historyAfter?: string;
  historyBefore?: string;
  queuedId?: string;
  promptSuggestion?: string;
  thread: Thread;
  turns: Turn[];
  items: Item[];
  approvals: Approval[];
  queue: QueuedMessage[];
  checkpoints: Checkpoint[];
  seq: number;
}
export interface ThreadListResponse {
  threads: Thread[];
  seq: number;
}
export interface MemorySource {
  location: string;
  note: string;
}
export interface MessagePayload {
  teamResult?: boolean;
  phase?: string;
  memorySources?: MemorySource[];
  attachments?: Attachment[];
  text: string;
  providerName?: string;
}
export interface ReasoningPayload {
  text: string;
  summary?: string;
  durationMs?: number;
}
export interface CommandPayload {
  command: string;
  cwd?: string;
  output?: string;
  exitCode?: number;
  durationMs?: number;
  action?: string;
  target?: string;
  background?: boolean;
  taskId?: string;
}
export interface FileChangeEntry {
  path: string;
  oldPath?: string;
  kind: string;
  diff?: string;
  added?: number;
  deleted?: number;
}
export interface FileChangePayload {
  error?: string;
  changes: FileChangeEntry[];
}
export interface ReadPayload {
  path: string;
  summary?: string;
  output?: string;
  imagePaths?: string[];
  durationMs?: number;
}
export interface SearchPayload {
  query: string;
  path?: string;
  output?: string;
  durationMs?: number;
}
export interface MCPToolPayload {
  server?: string;
  tool: string;
  input?: string;
  output?: string;
  durationMs?: number;
}
export interface WebSearchResult {
  title?: string;
  url: string;
}
export interface WebPayload {
  query?: string;
  url?: string;
  output?: string;
  results?: WebSearchResult[];
  durationMs?: number;
}
export interface PlanStep {
  text: string;
  status: string;
}
export interface PlanPayload {
  error?: string;
  title?: string;
  filePath?: string;
  text?: string;
  steps: PlanStep[];
}
export interface SubagentPayload {
  id?: string;
  tool?: string;
  name?: string;
  label?: string;
  groupId?: string;
  parentId?: string;
  prompt?: string;
  result?: string;
  status?: string;
  startedAt?: string;
  completedAt?: string;
  lastActivityAt?: string;
  durationMs?: number;
  tokenCount?: number;
  toolUses?: number;
  agentType?: string;
  taskId?: string;
  background?: boolean;
  needsYou?: boolean;
  steps?: SubagentStep[];
  stepsDropped?: number;
  agentsStates?: { [key: string]: any};
}
export interface SubagentStep {
  id: string;
  kind: string;
  title: string;
  detail?: string;
  status: string;
  startedAt?: string;
  durationMs?: number;
}
export interface StatusPayload {
  kind: string;
  label: string;
  detail?: string;
  fromAgent?: string;
  toAgent?: string;
  sourceThreadId?: string;
  sourceTitle?: string;
}
export interface ApprovalPayload {
  requestId: string;
  kind: string;
  summary: string;
  command?: string;
  paths?: string[];
  options?: string[];
  decision?: string;
}
export interface ErrorPayload {
  rewoundThrough?: string;
  message: string;
  code?: string;
  failureKind?: string;
  resetAt?: string;
  window?: string;
  account?: string;
  details?: string;
  retryable?: boolean;
}
export interface CheckpointPayload {
  turnId: string;
  phase: string;
  ref: string;
  commit: string;
}
export interface HandoffPayload {
  fromProvider: string;
  toProvider: string;
  fromModel?: string;
  toModel?: string;
  summary: string;
}
export interface ThreadStatusEventData {
  status: ThreadStatus;
  provider?: string;
  model?: string;
  settings?: TurnSettings;
}
export interface ItemDeltaEventData {
  delta: string;
}
export interface RepoChangedEventData {
  headChanged: boolean;
  gitStateChanged: boolean;
  repo: string;
  version: number;
}
export interface ThreadCreateRequest {
  projectless?: boolean;
  issue?: LinkedIssue;
  workspaceId?: string;
  title?: string;
  provider?: string;
  model?: string;
  settings?: TurnSettings;
}
export interface ThreadSendRequest {
  projectless?: boolean;
  trustScratch?: boolean;
  workspaceId?: string;
  teamId?: string;
  teamVersion?: number;
  repo: string;
  id?: string;
  provider?: string;
  model?: string;
  isolated?: boolean;
  prompt: string;
  delivery?: string;
  attachments?: Attachment[];
  settings?: TurnSettings;
}
export interface ThreadIDRequest {
  id: string;
}
export interface ThreadRenameRequest {
  id: string;
  title: string;
}
export interface ThreadsListRequest {
  repo?: string;
  includeArchived?: boolean;
}
export interface ApprovalRespondRequest {
  id: string;
  decision: string;
  feedback?: string;
  answers?: QuestionAnswer[];
}
export interface QueueRemoveRequest {
  id: string;
}
export interface CheckpointRevertRequest {
  threadId: string;
  turnId: string;
}
