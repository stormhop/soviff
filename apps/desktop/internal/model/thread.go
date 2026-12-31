package model

import (
	"encoding/json"
	"slices"
	"strings"
	"time"
)

func ChatTitle(prompt string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(prompt), "\n")
	title := []rune(strings.Join(strings.Fields(line), " "))
	if len(title) > 70 {
		return strings.TrimSpace(string(title[:69])) + "…"
	}
	return string(title)
}

func IsDefaultChatTitle(title string) bool {
	switch strings.TrimSpace(title) {
	case "", "New chat", "New thread", "Codex Chat", "Claude Chat", "Claude Code Chat", "Antigravity Chat":
		return true
	}
	return false
}

type ThreadStatus string

const (
	ThreadIdle            ThreadStatus = "idle"
	ThreadStarting        ThreadStatus = "starting"
	ThreadRunning         ThreadStatus = "running"
	ThreadWaitingApproval ThreadStatus = "waiting_approval"
	ThreadPaused          ThreadStatus = "paused"
	ThreadCompleted       ThreadStatus = "completed"
	ThreadFailed          ThreadStatus = "failed"
	ThreadStopped         ThreadStatus = "stopped"
)

type ItemKind string

const (
	ItemUserMessage      ItemKind = "user_message"
	ItemAssistantMessage ItemKind = "assistant_message"
	ItemReasoning        ItemKind = "reasoning"
	ItemCommand          ItemKind = "command"
	ItemFileChange       ItemKind = "file_change"
	ItemRead             ItemKind = "read"
	ItemSearch           ItemKind = "search"
	ItemMCPTool          ItemKind = "mcp_tool"
	ItemWeb              ItemKind = "web"
	ItemPlan             ItemKind = "plan"
	ItemApproval         ItemKind = "approval"
	ItemError            ItemKind = "error"
	ItemCheckpoint       ItemKind = "checkpoint"
	ItemSubagent         ItemKind = "subagent"
	ItemHandoff          ItemKind = "handoff"
	ItemStatusNotice     ItemKind = "status"
)

type ItemStatus string

const (
	ItemInProgress ItemStatus = "in_progress"
	ItemCompleted  ItemStatus = "completed"
	ItemFailed     ItemStatus = "failed"
	ItemDeclined   ItemStatus = "declined"
)

type EventType string

const (
	EventWorkerClosed         EventType = "orchestration.worker.closed"
	EventOrchestrationUpdated EventType = "orchestration.updated"
	EventActivityCreated      EventType = "activity.created"
	EventActivityUpdated      EventType = "activity.updated"
	EventProjectUpdated       EventType = "project.updated"
	EventProjectRemoved       EventType = "project.removed"
	EventWorkspaceCreated     EventType = "workspace.created"
	EventWorkspaceUpdated     EventType = "workspace.updated"
	EventWorkspaceRemoved     EventType = "workspace.removed"
	EventThreadCreated        EventType = "thread.created"
	EventThreadAttention      EventType = "thread.attention"
	EventThreadUpdated        EventType = "thread.updated"
	EventThreadStatus         EventType = "thread.status"
	EventThreadDeleted        EventType = "thread.deleted"
	EventTurnStarted          EventType = "turn.started"
	EventTurnCompleted        EventType = "turn.completed"
	EventItemStarted          EventType = "item.started"
	EventItemDelta            EventType = "item.delta"
	EventItemCompleted        EventType = "item.completed"
	EventItemUpdated          EventType = "item.updated"
	EventApprovalRequested    EventType = "approval.requested"
	EventApprovalResolved     EventType = "approval.resolved"
	EventUsageUpdated         EventType = "usage.updated"
	EventQueueUpdated         EventType = "queue.updated"
	EventCheckpointCreated    EventType = "checkpoint.created"
	EventSettingsUpdated      EventType = "settings.updated"
	EventAgentRuntimeUpdated  EventType = "agent.runtime.updated"
	EventRepoChanged          EventType = "repo.changed"
	EventPromptSuggestion     EventType = "prompt.suggestion"
)

type ProviderCapabilities struct {
	Modes         []string `json:"modes"`
	Effort        []string `json:"effort,omitempty"`
	Approvals     bool     `json:"approvals"`
	Interrupt     bool     `json:"interrupt"`
	Resume        bool     `json:"resume"`
	StreamText    bool     `json:"streamText"`
	Usage         bool     `json:"usage"`
	ContextWindow bool     `json:"contextWindow"`
	Cost          bool     `json:"cost"`
	Plan          bool     `json:"plan"`
	Compact       bool     `json:"compact"`
	Images        bool     `json:"images"`
	Rollback      bool     `json:"rollback"`
	Goal          bool     `json:"goal"`
}

type Attachment struct {
	Kind     string `json:"kind"`
	Path     string `json:"path,omitempty"`
	Label    string `json:"label,omitempty"`
	Content  string `json:"content,omitempty"`
	MimeType string `json:"mimeType,omitempty"`
}

func TurnInputSize(prompt string, input []Attachment) int {
	size := len(prompt)
	for _, a := range input {
		if a.Kind == "image" {
			size += len(a.Kind) + len(a.Path) + len(a.MimeType) + len(a.Label)
			continue
		}
		size += len(a.Kind) + len(a.Content) + len(a.Path) + len(a.MimeType) + len(a.Label)
	}
	return size
}

func HasTurnAttachment(input []Attachment) bool {
	return slices.ContainsFunc(input, func(a Attachment) bool {
		return a.Kind == "image" || ((a.Kind == "file" || a.Kind == "folder") && a.Path != "")
	})
}

type TurnSettings struct {
	Plan        bool   `json:"plan,omitempty"`
	ServiceTier string `json:"serviceTier,omitempty"`
	Mode        string `json:"mode,omitempty"`
	Effort      string `json:"effort,omitempty"`
}

const LongContextTokens = 272000

type Usage struct {
	InputTokens   int     `json:"inputTokens,omitempty"`
	OutputTokens  int     `json:"outputTokens,omitempty"`
	CachedTokens  int     `json:"cachedTokens,omitempty"`
	LongInput     int     `json:"longInput,omitempty"`
	LongOutput    int     `json:"longOutput,omitempty"`
	LongCached    int     `json:"longCached,omitempty"`
	ContextTokens int     `json:"contextTokens,omitempty"`
	ContextWindow int     `json:"contextWindow,omitempty"`
	CostUSD       float64 `json:"costUSD,omitempty"`
	CostKnown     bool    `json:"costKnown,omitempty"`
}

func (u *Usage) AddRequest(input, cached, output int) {
	u.InputTokens += input
	u.CachedTokens += cached
	u.OutputTokens += output
	if input > LongContextTokens {
		u.LongInput += input
		u.LongCached += cached
		u.LongOutput += output
	}
}

type LinkedIssue struct {
	SiteID string `json:"siteId,omitempty"`
	Key    string `json:"key"`
	Title  string `json:"title"`
	URL    string `json:"url,omitempty"`
	Type   string `json:"type,omitempty"`
}

type Thread struct {
	CopiedHistory bool   `json:"-"`
	Team          *Team  `json:"team,omitempty"`
	TeamRole      string `json:"teamRole,omitempty"`
	TeamParentID  string `json:"teamParentId,omitempty"`

	Issue                     *LinkedIssue   `json:"issue,omitempty"`
	Goal                      *ThreadGoal    `json:"goal,omitempty"`
	LastTurnEndedAt           string         `json:"lastTurnEndedAt,omitempty"`
	WorkspacePath             string         `json:"workspacePath,omitempty"`
	WorkspaceID               string         `json:"workspaceId,omitempty"`
	TargetBranch              string         `json:"targetBranch,omitempty"`
	Outcome                   string         `json:"outcome,omitempty"`
	FinishCleanup             *FinishCleanup `json:"-"`
	Added                     int            `json:"added,omitempty"`
	Deleted                   int            `json:"deleted,omitempty"`
	HasChanges                bool           `json:"hasChanges,omitempty"`
	LastCheckoutBranch        string         `json:"lastCheckoutBranch,omitempty"`
	ID                        string         `json:"id"`
	Repo                      string         `json:"repo"`
	Worktree                  string         `json:"worktree,omitempty"`
	Branch                    string         `json:"branch,omitempty"`
	BaseCommit                string         `json:"baseCommit,omitempty"`
	Title                     string         `json:"title"`
	Provider                  string         `json:"provider"`
	Model                     string         `json:"model"`
	Status                    ThreadStatus   `json:"status"`
	Settings                  TurnSettings   `json:"settings"`
	Usage                     Usage          `json:"usage"`
	CreatedAt                 time.Time      `json:"createdAt"`
	UpdatedAt                 time.Time      `json:"updatedAt"`
	NotificationsMuted        *bool          `json:"notificationsMuted,omitempty"`
	Unread                    bool           `json:"unread,omitempty"`
	NeedsDecision             bool           `json:"needsDecision,omitempty"`
	Archived                  bool           `json:"archived,omitempty"`
	QueuePaused               bool           `json:"queuePaused,omitempty"`
	QueuePauseReason          string         `json:"queuePauseReason,omitempty"`
	UsageLimitResetAt         string         `json:"usageLimitResetAt,omitempty"`
	UsageLimitWindow          string         `json:"usageLimitWindow,omitempty"`
	UsageLimitAccount         string         `json:"usageLimitAccount,omitempty"`
	UsageLimitAutoAt          string         `json:"usageLimitAutoAt,omitempty"`
	UsageLimitCancelledTurnID string         `json:"usageLimitCancelledTurnId,omitempty"`
	RemoteID                  string         `json:"-"`
}

func (t Thread) IsProjectless() bool {
	return t.ID != "" && t.WorkspaceID == "" && t.Repo == "" && t.Worktree == ""
}

type Turn struct {
	ID               string    `json:"id"`
	ThreadID         string    `json:"threadId"`
	Index            int       `json:"index"`
	Status           string    `json:"status"`
	StartedAt        time.Time `json:"startedAt"`
	WorkingAt        time.Time `json:"workingAt,omitempty"`
	EndedAt          time.Time `json:"endedAt,omitempty"`
	Usage            Usage     `json:"usage"`
	CheckpointBefore string    `json:"checkpointBefore,omitempty"`
	CheckpointAfter  string    `json:"checkpointAfter,omitempty"`
}

type Item struct {
	Preview     bool            `json:"preview,omitempty"`
	ID          string          `json:"id"`
	TurnID      string          `json:"turnId"`
	Kind        ItemKind        `json:"kind"`
	Status      ItemStatus      `json:"status"`
	EndedAs     string          `json:"endedAs,omitempty"`
	CreatedAt   time.Time       `json:"createdAt,omitempty"`
	CompletedAt time.Time       `json:"completedAt,omitempty"`
	Payload     json.RawMessage `json:"payload"`
}

type Event struct {
	Seq      uint64          `json:"seq"`
	ThreadID string          `json:"threadId,omitempty"`
	TurnID   string          `json:"turnId,omitempty"`
	ItemID   string          `json:"itemId,omitempty"`
	Type     EventType       `json:"type"`
	Time     time.Time       `json:"time"`
	Data     json.RawMessage `json:"data,omitempty"`
}

type ApprovalSubject struct {
	Kind     string `json:"kind"`
	Text     string `json:"text,omitempty"`
	FilePath string `json:"filePath,omitempty"`
	URL      string `json:"url,omitempty"`
}

type ApprovalOption struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
	Preview     string `json:"preview,omitempty"`
	Intent      string `json:"intent,omitempty"`
}

type StructuredQuestion struct {
	ID          string           `json:"id"`
	Header      string           `json:"header,omitempty"`
	Question    string           `json:"question"`
	MultiSelect bool             `json:"multiSelect,omitempty"`
	Options     []ApprovalOption `json:"options,omitempty"`
	FreeText    bool             `json:"freeText,omitempty"`
	Multiline   bool             `json:"multiline,omitempty"`
	Placeholder string           `json:"placeholder,omitempty"`
	Skippable   bool             `json:"skippable,omitempty"`
}

type QuestionAnswer struct {
	QuestionID string   `json:"questionId"`
	OptionIDs  []string `json:"optionIds,omitempty"`
	Other      string   `json:"other,omitempty"`
}

type Approval struct {
	ID                string               `json:"id"`
	ThreadID          string               `json:"threadId"`
	TurnID            string               `json:"turnId"`
	ItemID            string               `json:"itemId"`
	Kind              string               `json:"kind"`
	Tool              string               `json:"tool,omitempty"`
	DisplayName       string               `json:"displayName,omitempty"`
	Description       string               `json:"description,omitempty"`
	DecisionReason    string               `json:"decisionReason,omitempty"`
	BlockedPath       string               `json:"blockedPath,omitempty"`
	PersonOnly        bool                 `json:"personOnly,omitempty"`
	Subject           *ApprovalSubject     `json:"subject,omitempty"`
	Summary           string               `json:"summary"`
	Command           string               `json:"command,omitempty"`
	Paths             []string             `json:"paths,omitempty"`
	Options           []string             `json:"options,omitempty"`
	StructuredOptions []ApprovalOption     `json:"structuredOptions,omitempty"`
	Questions         []StructuredQuestion `json:"questions,omitempty"`
	Answers           []QuestionAnswer     `json:"answers,omitempty"`
	Feedback          string               `json:"feedback,omitempty"`
	ResolvedBy        string               `json:"resolvedBy,omitempty"`
	Agent             string               `json:"agent,omitempty"`
	AgentItemID       string               `json:"agentItemId,omitempty"`
	AutoDecision      string               `json:"autoDecision,omitempty"`
	Rule              *PermissionRule      `json:"rule,omitempty"`
	Status            string               `json:"status"`
	Decision          string               `json:"decision,omitempty"`
	CreatedAt         time.Time            `json:"createdAt"`
	ResolvedAt        time.Time            `json:"resolvedAt,omitempty"`
}

const (
	QueueWaiting  = "waiting"
	QueueReturned = "returned"
	QueueSending  = "sending"

	UnconfirmedDelivery = "Soviff could not confirm that the agent received this message. Check the chat before sending it again."
)

type QueuedMessage struct {
	ID                string       `json:"id"`
	ThreadID          string       `json:"threadId"`
	Prompt            string       `json:"prompt"`
	Provider          string       `json:"provider,omitempty"`
	Model             *string      `json:"model,omitempty"`
	Attachments       []Attachment `json:"attachments,omitempty"`
	Settings          TurnSettings `json:"settings,omitempty"`
	State             string       `json:"state,omitempty"`
	ReturnError       string       `json:"returnError,omitempty"`
	FromOrchestration bool         `json:"fromOrchestration,omitempty"`
	FromSender        string       `json:"fromSender,omitempty"`
	CreatedAt         time.Time    `json:"createdAt"`
	Order             string       `json:"-"`
}

type Checkpoint struct {
	WorkspaceID string `json:"workspaceId,omitempty"`

	Head      string    `json:"head,omitempty"`
	Branch    string    `json:"branch,omitempty"`
	IndexTree string    `json:"indexTree,omitempty"`
	Files     []File    `json:"files,omitempty"`
	ID        string    `json:"id"`
	ThreadID  string    `json:"threadId"`
	TurnID    string    `json:"turnId"`
	Phase     string    `json:"phase"`
	Ref       string    `json:"ref"`
	Commit    string    `json:"commit"`
	CreatedAt time.Time `json:"createdAt"`
}

type ThreadSnapshot struct {
	HistoryAfter     string          `json:"historyAfter,omitempty"`
	HistoryBefore    string          `json:"historyBefore,omitempty"`
	QueuedID         string          `json:"queuedId,omitempty"`
	PromptSuggestion string          `json:"promptSuggestion,omitempty"`
	Thread           Thread          `json:"thread"`
	Turns            []Turn          `json:"turns"`
	Items            []Item          `json:"items"`
	Approvals        []Approval      `json:"approvals"`
	Queue            []QueuedMessage `json:"queue"`
	Checkpoints      []Checkpoint    `json:"checkpoints"`
	Seq              uint64          `json:"seq"`
}

type ThreadListResponse struct {
	Threads []Thread `json:"threads"`
	Seq     uint64   `json:"seq"`
}

type MemorySource struct {
	Location string `json:"location"`
	Note     string `json:"note"`
}

type MessagePayload struct {
	TeamResult    bool           `json:"teamResult,omitempty"`
	Phase         string         `json:"phase,omitempty"`
	MemorySources []MemorySource `json:"memorySources,omitempty"`
	Attachments   []Attachment   `json:"attachments,omitempty"`
	Text          string         `json:"text"`
	ProviderName  string         `json:"providerName,omitempty"`
}

type ReasoningPayload struct {
	Text       string `json:"text"`
	Summary    string `json:"summary,omitempty"`
	DurationMS int64  `json:"durationMs,omitempty"`
}

type CommandPayload struct {
	Command    string `json:"command"`
	Cwd        string `json:"cwd,omitempty"`
	Output     string `json:"output,omitempty"`
	ExitCode   *int   `json:"exitCode,omitempty"`
	DurationMS int64  `json:"durationMs,omitempty"`
	Action     string `json:"action,omitempty"`
	Target     string `json:"target,omitempty"`
	Background bool   `json:"background,omitempty"`
	TaskID     string `json:"taskId,omitempty"`
}

type FileChangeEntry struct {
	Path    string `json:"path"`
	OldPath string `json:"oldPath,omitempty"`
	Kind    string `json:"kind"`
	Diff    string `json:"diff,omitempty"`
	Added   int    `json:"added,omitempty"`
	Deleted int    `json:"deleted,omitempty"`
}

type FileChangePayload struct {
	Error   string            `json:"error,omitempty"`
	Changes []FileChangeEntry `json:"changes"`
}

type ReadPayload struct {
	Path       string   `json:"path"`
	Summary    string   `json:"summary,omitempty"`
	Output     string   `json:"output,omitempty"`
	ImagePaths []string `json:"imagePaths,omitempty"`
	DurationMS int64    `json:"durationMs,omitempty"`
}

type SearchPayload struct {
	Query      string `json:"query"`
	Path       string `json:"path,omitempty"`
	Output     string `json:"output,omitempty"`
	DurationMS int64  `json:"durationMs,omitempty"`
}

type MCPToolPayload struct {
	Server     string `json:"server,omitempty"`
	Tool       string `json:"tool"`
	Input      string `json:"input,omitempty"`
	Output     string `json:"output,omitempty"`
	DurationMS int64  `json:"durationMs,omitempty"`
}

type WebSearchResult struct {
	Title string `json:"title,omitempty"`
	URL   string `json:"url"`
}

type WebPayload struct {
	Query      string            `json:"query,omitempty"`
	URL        string            `json:"url,omitempty"`
	Output     string            `json:"output,omitempty"`
	Results    []WebSearchResult `json:"results,omitempty"`
	DurationMS int64             `json:"durationMs,omitempty"`
}

type PlanStep struct {
	Text   string `json:"text"`
	Status string `json:"status"`
}

type PlanPayload struct {
	Error    string     `json:"error,omitempty"`
	Title    string     `json:"title,omitempty"`
	FilePath string     `json:"filePath,omitempty"`
	Text     string     `json:"text,omitempty"`
	Steps    []PlanStep `json:"steps"`
}

type SubagentPayload struct {
	ID             string         `json:"id,omitempty"`
	Tool           string         `json:"tool,omitempty"`
	Name           string         `json:"name,omitempty"`
	Label          string         `json:"label,omitempty"`
	GroupID        string         `json:"groupId,omitempty"`
	ParentID       string         `json:"parentId,omitempty"`
	Prompt         string         `json:"prompt,omitempty"`
	Result         string         `json:"result,omitempty"`
	Status         string         `json:"status,omitempty"`
	StartedAt      string         `json:"startedAt,omitempty"`
	CompletedAt    string         `json:"completedAt,omitempty"`
	LastActivityAt string         `json:"lastActivityAt,omitempty"`
	DurationMS     int64          `json:"durationMs,omitempty"`
	TokenCount     int            `json:"tokenCount,omitempty"`
	ToolUses       int            `json:"toolUses,omitempty"`
	AgentType      string         `json:"agentType,omitempty"`
	TaskID         string         `json:"taskId,omitempty"`
	Background     bool           `json:"background,omitempty"`
	NeedsYou       bool           `json:"needsYou,omitempty"`
	Steps          []SubagentStep `json:"steps,omitempty"`
	StepsDropped   int            `json:"stepsDropped,omitempty"`
	AgentsStates   map[string]any `json:"agentsStates,omitempty"`
}

type SubagentStep struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Title      string `json:"title"`
	Detail     string `json:"detail,omitempty"`
	Status     string `json:"status"`
	StartedAt  string `json:"startedAt,omitempty"`
	DurationMS int64  `json:"durationMs,omitempty"`
}

type StatusPayload struct {
	Kind           string `json:"kind"`
	Label          string `json:"label"`
	Detail         string `json:"detail,omitempty"`
	FromAgent      string `json:"fromAgent,omitempty"`
	ToAgent        string `json:"toAgent,omitempty"`
	SourceThreadID string `json:"sourceThreadId,omitempty"`
	SourceTitle    string `json:"sourceTitle,omitempty"`
}

type ApprovalPayload struct {
	RequestID string   `json:"requestId"`
	Kind      string   `json:"kind"`
	Summary   string   `json:"summary"`
	Command   string   `json:"command,omitempty"`
	Paths     []string `json:"paths,omitempty"`
	Options   []string `json:"options,omitempty"`
	Decision  string   `json:"decision,omitempty"`
}

type ErrorPayload struct {
	RewoundThrough string `json:"rewoundThrough,omitempty"`
	Message        string `json:"message"`
	Code           string `json:"code,omitempty"`
	FailureKind    string `json:"failureKind,omitempty"`
	ResetAt        string `json:"resetAt,omitempty"`
	Window         string `json:"window,omitempty"`
	Account        string `json:"account,omitempty"`
	Details        string `json:"details,omitempty"`
	Retryable      bool   `json:"retryable,omitempty"`
}

type CheckpointPayload struct {
	TurnID string `json:"turnId"`
	Phase  string `json:"phase"`
	Ref    string `json:"ref"`
	Commit string `json:"commit"`
}

type HandoffPayload struct {
	FromProvider string `json:"fromProvider"`
	ToProvider   string `json:"toProvider"`
	FromModel    string `json:"fromModel,omitempty"`
	ToModel      string `json:"toModel,omitempty"`
	Summary      string `json:"summary"`
}

type ThreadStatusEventData struct {
	Status   ThreadStatus  `json:"status"`
	Provider string        `json:"provider,omitempty"`
	Model    *string       `json:"model,omitempty"`
	Settings *TurnSettings `json:"settings,omitempty"`
}

type ItemDeltaEventData struct {
	Delta string `json:"delta"`
}

type RepoChangedEventData struct {
	HeadChanged     bool   `json:"headChanged"`
	GitStateChanged bool   `json:"gitStateChanged"`
	Repo            string `json:"repo"`
	Version         uint64 `json:"version"`
}

type ThreadCreateRequest struct {
	Projectless bool         `json:"projectless,omitempty"`
	Issue       *LinkedIssue `json:"issue,omitempty"`
	WorkspaceID string       `json:"workspaceId,omitempty"`
	Title       string       `json:"title,omitempty"`
	Provider    string       `json:"provider,omitempty"`
	Model       string       `json:"model,omitempty"`
	Settings    TurnSettings `json:"settings,omitempty"`
}

type ThreadSendRequest struct {
	Projectless  bool   `json:"projectless,omitempty"`
	TrustScratch bool   `json:"trustScratch,omitempty"`
	WorkspaceID  string `json:"workspaceId,omitempty"`
	TeamID       string `json:"teamId,omitempty"`
	TeamVersion  int    `json:"teamVersion,omitempty"`

	Repo        string       `json:"repo"`
	ID          string       `json:"id,omitempty"`
	Provider    string       `json:"provider,omitempty"`
	Model       *string      `json:"model,omitempty"`
	Isolated    bool         `json:"isolated,omitempty"`
	Prompt      string       `json:"prompt"`
	Delivery    string       `json:"delivery,omitempty"`
	Attachments []Attachment `json:"attachments,omitempty"`
	Settings    TurnSettings `json:"settings,omitempty"`
}

type ThreadIDRequest struct {
	ID string `json:"id"`
}

type ThreadRenameRequest struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

type ThreadsListRequest struct {
	Repo            string `json:"repo,omitempty"`
	IncludeArchived bool   `json:"includeArchived,omitempty"`
}

type ApprovalRespondRequest struct {
	ID       string           `json:"id"`
	Decision string           `json:"decision"`
	Feedback string           `json:"feedback,omitempty"`
	Answers  []QuestionAnswer `json:"answers,omitempty"`
}

type QueueRemoveRequest struct {
	ID string `json:"id"`
}

type CheckpointRevertRequest struct {
	ThreadID string `json:"threadId"`
	TurnID   string `json:"turnId"`
}
