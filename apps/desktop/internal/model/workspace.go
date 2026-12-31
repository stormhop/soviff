package model

import "time"

type FoundWorktree struct {
	Path   string `json:"path"`
	Branch string `json:"branch,omitempty"`
	Hidden bool   `json:"hidden,omitempty"`
}

type WorkTask struct {
	Branch     string `json:"branch,omitempty"`
	BaseRef    string `json:"baseRef,omitempty"`
	IssueSite  string `json:"issueSite,omitempty"`
	IssueKey   string `json:"issueKey,omitempty"`
	IssueURL   string `json:"issueUrl,omitempty"`
	ThreadID   string `json:"threadId,omitempty"`
	OwnsFolder bool   `json:"ownsFolder,omitempty"`
}

type LocalCheckout struct {
	WorkspaceID    string `json:"workspaceId"`
	Branch         string `json:"branch"`
	Commit         string `json:"commit"`
	PreviousBranch string `json:"previousBranch,omitempty"`
	PreviousHead   string `json:"previousHead"`
}

type Project struct {
	Task                    *WorkTask       `json:"task,omitempty"`
	LocalCheckout           *LocalCheckout  `json:"localCheckout,omitempty"`
	FoundWorktrees          []FoundWorktree `json:"foundWorktrees,omitempty"`
	PathUnavailable         bool            `json:"pathUnavailable,omitempty"`
	AgentTrust              string          `json:"agentTrust,omitempty"`
	LocalSetup              string          `json:"localSetup,omitempty"`
	LocalArchive            string          `json:"localArchive,omitempty"`
	CommandSourcePolicy     string          `json:"commandSourcePolicy,omitempty"`
	SetupAgentStartupPolicy string          `json:"setupAgentStartupPolicy,omitempty"`

	SetupRunPolicy        string              `json:"setupRunPolicy,omitempty"`
	TrustedSetupHash      string              `json:"trustedSetupHash,omitempty"`
	TrustedArchiveHash    string              `json:"trustedArchiveHash,omitempty"`
	SharedPaths           []string            `json:"sharedPaths,omitempty"`
	BranchPrefix          string              `json:"branchPrefix,omitempty"`
	SparsePresets         map[string][]string `json:"sparsePresets,omitempty"`
	KeepLocalMainUpToDate *bool               `json:"keepLocalMainUpToDate,omitempty"`

	ID                string       `json:"id"`
	Path              string       `json:"path"`
	Kind              string       `json:"kind"`
	DisplayName       string       `json:"displayName"`
	BadgeColor        string       `json:"badgeColor"`
	Icon              *ProjectIcon `json:"icon,omitempty"`
	ComparisonBaseRef string       `json:"comparisonBaseRef,omitempty"`
	WorktreeBaseRef   string       `json:"worktreeBaseRef,omitempty"`
	WorktreeBasePath  string       `json:"worktreeBasePath,omitempty"`
	GitUsername       string       `json:"gitUsername,omitempty"`
	ProjectGroupName  string       `json:"projectGroupName,omitempty"`
	ProjectGroupID    string       `json:"projectGroupId,omitempty"`
	SpaceID           string       `json:"spaceId,omitempty"`
	SortOrder         int          `json:"sortOrder"`
	HiddenAt          *time.Time   `json:"hiddenAt,omitempty"`
	AddedAt           time.Time    `json:"addedAt"`
}

type WorkspaceTab struct {
	Title   string `json:"title,omitempty"`
	Command string `json:"command,omitempty"`
	Color   string `json:"color,omitempty"`
}

type CheckSummary struct {
	Passed  int `json:"passed"`
	Failed  int `json:"failed"`
	Pending int `json:"pending"`
}
type HostedReview struct {
	FailureID string       `json:"failureId,omitempty"`
	Provider  string       `json:"provider"`
	Number    int          `json:"number"`
	State     string       `json:"state"`
	IsDraft   bool         `json:"isDraft"`
	URL       string       `json:"url"`
	Checks    CheckSummary `json:"checks"`
}
type Workspace struct {
	TaskID          string         `json:"taskId,omitempty"`
	TaskReady       bool           `json:"taskReady,omitempty"`
	HiddenAt        *time.Time     `json:"hiddenAt,omitempty"`
	PathUnavailable bool           `json:"pathUnavailable,omitempty"`
	ReviewOverride  int            `json:"reviewOverride,omitempty"`
	Review          *HostedReview  `json:"review,omitempty"`
	SetupPrepared   bool           `json:"setupPrepared,omitempty"`
	SetupDecision   string         `json:"setupDecision,omitempty"`
	SetupLog        string         `json:"setupLog,omitempty"`
	SetupWarnings   []string       `json:"setupWarnings,omitempty"`
	SetupHash       string         `json:"setupHash,omitempty"`
	DefaultTabs     []WorkspaceTab `json:"defaultTabs,omitempty"`
	StartupModel    string         `json:"startupModel,omitempty"`
	PermissionMode  string         `json:"permissionMode,omitempty"`
	StartupThreadID string         `json:"startupThreadId,omitempty"`

	Prunable               bool                  `json:"prunable,omitempty"`
	ArchivedCheckout       *ArchivedCheckout     `json:"archivedCheckout,omitempty"`
	ID                     string                `json:"id"`
	ProjectID              string                `json:"projectId"`
	Kind                   string                `json:"kind"`
	Path                   string                `json:"path"`
	Branch                 string                `json:"branch,omitempty"`
	Head                   string                `json:"head,omitempty"`
	BaseRef                string                `json:"baseRef,omitempty"`
	ComparisonBaseRef      *string               `json:"comparisonBaseRef,omitempty"`
	IsMain                 bool                  `json:"isMain"`
	DisplayName            string                `json:"displayName"`
	DisplayNameIsPinned    bool                  `json:"displayNameIsPinned,omitempty"`
	Comment                string                `json:"comment"`
	WorkspaceStatus        string                `json:"workspaceStatus,omitempty"`
	ParentID               string                `json:"parentId,omitempty"`
	LinkedItems            []WorkspaceAttachment `json:"linkedItems,omitempty"`
	IsArchived             bool                  `json:"isArchived"`
	IsSleeping             bool                  `json:"isSleeping"`
	IsUnread               bool                  `json:"isUnread"`
	IsPinned               bool                  `json:"isPinned"`
	IsMuted                bool                  `json:"isMuted"`
	SortOrder              int                   `json:"sortOrder"`
	ManualOrder            *int                  `json:"manualOrder,omitempty"`
	LastOpenedAt           *time.Time            `json:"lastOpenedAt,omitempty"`
	LastActivityAt         time.Time             `json:"lastActivityAt"`
	CreatedAt              time.Time             `json:"createdAt"`
	CreationSource         string                `json:"creationSource,omitempty"`
	CreatedWithAgent       string                `json:"createdWithAgent,omitempty"`
	PreserveBranchOnDelete bool                  `json:"preserveBranchOnDelete,omitempty"`
	BranchNameIsUserChosen bool                  `json:"branchNameIsUserChosen,omitempty"`
	SparseDirectories      []string              `json:"sparseDirectories,omitempty"`
	SetupState             string                `json:"setupState,omitempty"`
	SetupError             string                `json:"setupError,omitempty"`
	Added                  int                   `json:"added"`
	Deleted                int                   `json:"deleted"`
	Status                 string                `json:"status"`
}

type WorkspaceAttachment struct {
	Provider   string `json:"provider"`
	Type       string `json:"type"`
	Number     int    `json:"number"`
	Identifier string `json:"identifier,omitempty"`
	Title      string `json:"title,omitempty"`
	URL        string `json:"url,omitempty"`
}

type ArchivedCheckout struct {
	Branch     string    `json:"branch"`
	ArchivedAt time.Time `json:"archivedAt"`
}
type ProjectIcon struct {
	Type   string `json:"type"`
	Name   string `json:"name,omitempty"`
	Emoji  string `json:"emoji,omitempty"`
	Text   string `json:"text,omitempty"`
	Src    string `json:"src,omitempty"`
	Source string `json:"source,omitempty"`
	Label  string `json:"label,omitempty"`
}
