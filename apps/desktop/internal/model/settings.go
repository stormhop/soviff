package model

import (
	"path/filepath"
	"slices"
)

type CheckpointSettings struct {
	Enabled bool `json:"enabled"`
}

type ReviewPreferences struct {
	Sources    map[string]bool `json:"sources"`
	Draft      bool            `json:"draft"`
	Open       bool            `json:"open"`
	Template   bool            `json:"template"`
	JiraCasing string          `json:"jiraCasing"`
}
type AppSettings = GlobalSettings

type BoardStatus struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Color  string `json:"color"`
	Icon   string `json:"icon"`
	Hidden bool   `json:"hidden,omitempty"`
}

type OnboardingProgress struct {
	Step      int   `json:"step"`
	Done      bool  `json:"done"`
	Completed []int `json:"completed"`
}

type GlobalSettings struct {
	Onboarding                              *OnboardingProgress   `json:"onboarding,omitempty"`
	PollClaudeUsage                         bool                  `json:"pollClaudeUsage"`
	HiddenStatusSegments                    []string              `json:"hiddenStatusSegments"`
	UsageDetailed                           bool                  `json:"usageDetailed"`
	UsageRemaining                          bool                  `json:"usageRemaining"`
	PromptCacheTimerEnabled                 bool                  `json:"promptCacheTimerEnabled"`
	PromptCacheTtlMs                        int                   `json:"promptCacheTtlMs"`
	CheckAgentCliUpdates                    bool                  `json:"checkAgentCliUpdates"`
	ShareCodexHistory                       bool                  `json:"shareCodexHistory"`
	ClaudeAccountSwitchRunningSessions      string                `json:"claudeAccountSwitchRunningSessions"`
	AntigravityAccountSwitchRunningSessions string                `json:"antigravityAccountSwitchRunningSessions"`
	TerminalShellArgs                       string                `json:"terminalShellArgs"`
	AskBeforeClosingRunningTerminals        bool                  `json:"askBeforeClosingRunningTerminals"`
	TerminalLightTheme                      string                `json:"terminalLightTheme"`
	TerminalDarkTheme                       string                `json:"terminalDarkTheme"`
	TerminalShell                           string                `json:"terminalShell"`
	TerminalLimit                           int                   `json:"terminalLimit"`
	TerminalScrollback                      int                   `json:"terminalScrollback"`
	TerminalFont                            string                `json:"terminalFont"`
	TerminalSize                            int                   `json:"terminalSize"`
	TerminalWeight                          string                `json:"terminalWeight"`
	TerminalLineHeight                      float64               `json:"terminalLineHeight"`
	TerminalCursor                          string                `json:"terminalCursor"`
	TerminalBlink                           bool                  `json:"terminalBlink"`
	TerminalGPU                             bool                  `json:"terminalGPU"`
	TerminalBoldBright                      bool                  `json:"terminalBoldBright"`
	TerminalMinimumContrast                 float64               `json:"terminalMinimumContrast"`
	TerminalInlineImages                    bool                  `json:"terminalInlineImages"`
	TerminalLigatures                       bool                  `json:"terminalLigatures"`
	TerminalOptionAlt                       bool                  `json:"terminalOptionAlt"`
	TerminalCopySelect                      bool                  `json:"terminalCopySelect"`
	TerminalRightPaste                      bool                  `json:"terminalRightPaste"`
	TerminalFocusMouse                      bool                  `json:"terminalFocusMouse"`
	TerminalClipboard                       bool                  `json:"terminalClipboard"`
	TerminalTheme                           string                `json:"terminalTheme"`
	TerminalInactiveOpacity                 float64               `json:"terminalInactiveOpacity"`
	TerminalCursorOpacity                   float64               `json:"terminalCursorOpacity"`
	TerminalDarkColors                      string                `json:"terminalDarkColors"`
	TerminalLightColors                     string                `json:"terminalLightColors"`
	OrchestrationEnabled                    bool                  `json:"orchestrationEnabled"`
	MaximumParallelWorkers                  int                   `json:"maximumParallelWorkers"`
	NestedWorkerMaxDepth                    int                   `json:"nestedWorkerMaxDepth"`
	OrchestrationAutoCloseWorkers           bool                  `json:"orchestrationAutoCloseWorkers"`
	IdleStopMinutes                         int                   `json:"idleStopMinutes"`
	WorkersInheritPermissions               bool                  `json:"workersInheritPermissions"`
	CoordinatorApprovals                    bool                  `json:"coordinatorApprovals"`
	ChatQueueFollowups                      bool                  `json:"chatQueueFollowups"`
	ChatSendWithModifier                    bool                  `json:"chatSendWithModifier"`
	ChatAutoContinue                        bool                  `json:"chatAutoContinue"`
	SkipCodexResetConfirmation              bool                  `json:"skipCodexResetConfirmation"`
	AgentPermissionDefault                  string                `json:"agentPermissionDefault"`
	AgentPermissionOverrides                map[string]string     `json:"agentPermissionOverrides"`
	AgentDefaultArgs                        map[string]string     `json:"agentDefaultArgs"`
	DisabledAgents                          []string              `json:"disabledAgents"`
	ChatWidth                               string                `json:"chatWidth"`
	GeneratedChatTitles                     bool                  `json:"generatedChatTitles"`
	KeepComputerAwake                       string                `json:"keepComputerAwake"`
	AgentWorkspaceTrustEnabled              bool                  `json:"agentWorkspaceTrustEnabled"`
	ShortcutOverrides                       map[string][][]string `json:"shortcutOverrides"`
	TerminalShortcutPolicy                  string                `json:"terminalShortcutPolicy"`
	AutoCleanup                             bool                  `json:"autoCleanup"`
	DeleteWorkspaceChats                    bool                  `json:"deleteWorkspaceChats"`
	AlwaysForceDelete                       bool                  `json:"alwaysForceDelete"`
	CleanupMerged                           bool                  `json:"cleanupMerged"`
	CleanupUnchanged                        bool                  `json:"cleanupUnchanged"`
	CleanupUnchangedDays                    int                   `json:"cleanupUnchangedDays"`
	CleanupInactive                         bool                  `json:"cleanupInactive"`
	CleanupInactiveDays                     int                   `json:"cleanupInactiveDays"`
	CleanupAction                           string                `json:"cleanupAction"`
	CleanupKeepWhen                         string                `json:"cleanupKeepWhen"`

	NewWorkspaceAgent     string `json:"newWorkspaceAgent,omitempty"`
	NewWorkspaceMode      string `json:"newWorkspaceMode,omitempty"`
	WorkspaceDirectory    string `json:"workspaceDirectory,omitempty"`
	DefaultWorktreeName   string `json:"defaultWorktreeName,omitempty"`
	BranchPrefix          string `json:"branchPrefix,omitempty"`
	KeepLocalMainUpToDate *bool  `json:"keepLocalMainUpToDate,omitempty"`

	Checkpoints                         CheckpointSettings `json:"checkpoints"`
	AutomaticAgent                      bool               `json:"automaticAgent"`
	Provider                            string             `json:"provider"`
	Mode                                string             `json:"mode"`
	Effort                              string             `json:"effort"`
	Worktree                            bool               `json:"worktree"`
	Retry                               bool               `json:"retry"`
	TestCommand                         string             `json:"testCommand,omitempty"`
	TestCommands                        map[string]string  `json:"testCommands,omitempty"`
	UILanguage                          string             `json:"uiLanguage"`
	ThemeMode                           string             `json:"themeMode"`
	DarkTheme                           string             `json:"darkTheme"`
	FrameMode                           string             `json:"frameMode"`
	ReviewLayout                        string             `json:"reviewLayout"`
	GitFileDiffLayout                   string             `json:"gitFileDiffLayout"`
	DockLayout                          string             `json:"dockLayout"`
	EditorPreviewTabsEnabled            bool               `json:"editorPreviewTabsEnabled"`
	CtrlTabOrderMode                    string             `json:"ctrlTabOrderMode"`
	ConfirmClosePinnedTab               bool               `json:"confirmClosePinnedTab"`
	DiffShowWhitespace                  bool               `json:"diffShowWhitespace"`
	EditorAutoSave                      bool               `json:"editorAutoSave"`
	EditorAutoSaveDelayMs               int                `json:"editorAutoSaveDelayMs"`
	EditorWordWrap                      bool               `json:"editorWordWrap"`
	EditorMinimap                       bool               `json:"editorMinimap"`
	EditorFinalNewline                  bool               `json:"editorFinalNewline"`
	EditorFont                          string             `json:"editorFont"`
	EditorSpellcheck                    bool               `json:"editorSpellcheck"`
	MarkdownView                        string             `json:"markdownView"`
	CollapseUnchanged                   bool               `json:"collapseUnchanged"`
	WrapLines                           bool               `json:"wrapLines"`
	CodeFontSize                        int                `json:"codeFontSize"`
	HostedReview                        ReviewPreferences  `json:"hostedReview"`
	CommitMessageRecipe                 string             `json:"commitMessageRecipe"`
	SourceControlGroupOrder             string             `json:"sourceControlGroupOrder"`
	SourceControlCompareAgainstUpstream bool               `json:"sourceControlCompareAgainstUpstream"`
	PushAfter                           bool               `json:"pushAfter"`
	CollapseViewed                      bool               `json:"collapseViewed"`
	NotificationsEnabled                bool               `json:"notificationsEnabled"`
	SuppressWhileFocused                bool               `json:"suppressWhileFocused"`
	NotifyBell                          bool               `json:"notifyBell"`
	NotifyChecks                        bool               `json:"notifyChecks"`
	BrowserHome                         string             `json:"browserHome"`
	BrowserZoom                         int                `json:"browserZoom"`
	BrowserSearch                       string             `json:"browserSearch"`
	TerminalMiddleClickBehavior         string             `json:"terminalMiddleClickBehavior"`
	ChatLinkClickBehavior               string             `json:"chatLinkClickBehavior"`
	BrowserRouting                      string             `json:"browserRouting"`
	BrowserLabels                       bool               `json:"browserLabels"`
	ShowAutomations                     bool               `json:"showAutomations"`
	AgentDashboard                      bool               `json:"agentDashboard"`
	DashboardShowIdle                   bool               `json:"dashboardShowIdle"`
	NotificationSound                   string             `json:"notificationSound"`
	NotificationVolume                  int                `json:"notificationVolume"`
	WorkspaceStatuses                   string             `json:"workspaceStatuses"`
	WorkspaceBoardStatuses              []BoardStatus      `json:"workspaceBoardStatuses,omitempty"`
	WorkspaceBoardColumnWidth           int                `json:"workspaceBoardColumnWidth,omitempty"`
	NotifyApproval                      bool               `json:"notifyApproval"`
	NotifyDone                          bool               `json:"notifyDone"`
	DefaultEditor                       string             `json:"defaultEditor"`
	Permissions                         PermissionSettings `json:"permissions"`
	MCPServers                          []MCPServer        `json:"mcpServers"`
}

type PermissionSettings struct {
	AllowedTools    []string         `json:"allowedTools"`
	DisallowedTools []string         `json:"disallowedTools"`
	Rules           []PermissionRule `json:"rules"`
}

type PermissionRule struct {
	Pattern  string `json:"pattern"`
	Tool     string `json:"tool"`
	Action   string `json:"action"`
	Scope    string `json:"scope"`
	Project  string `json:"project,omitempty"`
	Provider string `json:"provider,omitempty"`
	Source   string `json:"source,omitempty"`
}

type MCPServer struct {
	Name    string            `json:"name"`
	Command string            `json:"command"`
	Args    []string          `json:"args,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	Enabled bool              `json:"enabled"`
}

func (p PermissionSettings) Decision(provider, tool, target, project string) string {
	action, _, _ := p.Match(provider, tool, target, project)
	return action
}

func (p PermissionSettings) Match(provider, tool, target, project string) (string, PermissionRule, bool) {
	if slices.Contains(p.DisallowedTools, tool) {
		return "deny", PermissionRule{Tool: tool, Action: "deny", Scope: "all", Source: "disallowedTools"}, true
	}
	for _, rule := range p.Rules {
		if rule.Tool != tool || (rule.Provider != "" && rule.Provider != provider) || (rule.Scope == "project" && filepath.Clean(rule.Project) != filepath.Clean(project)) {
			continue
		}
		if rule.Pattern != "" {
			matchTarget := target
			if filepath.IsAbs(target) {
				if relative, err := filepath.Rel(project, target); err == nil {
					matchTarget = relative
				}
			}
			if rule.Source == "always" {
				if rule.Pattern != matchTarget {
					continue
				}
				return rule.Action, rule, true
			}
			matched, err := filepath.Match(rule.Pattern, matchTarget)
			if err != nil || !matched {
				continue
			}
		}
		return rule.Action, rule, true
	}
	if slices.Contains(p.AllowedTools, tool) {
		return "allow", PermissionRule{Tool: tool, Action: "allow", Scope: "all", Source: "allowedTools"}, true
	}
	return "", PermissionRule{}, false
}

type MenuCommand struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Menu        string `json:"menu"`
	Accelerator string `json:"accelerator,omitempty"`
	Enabled     bool   `json:"enabled"`
}

func DefaultAppSettings() AppSettings {
	return DefaultGlobalSettings()
}

func DefaultGlobalSettings() GlobalSettings {
	return GlobalSettings{
		MaximumParallelWorkers: 4, NestedWorkerMaxDepth: 4, OrchestrationAutoCloseWorkers: true, IdleStopMinutes: 30, WorkersInheritPermissions: true, ChatQueueFollowups: true, ChatAutoContinue: true,
		AgentPermissionDefault:   "full-access",
		AgentPermissionOverrides: map[string]string{},
		AgentDefaultArgs:         map[string]string{},
		DisabledAgents:           []string{},
		PromptCacheTtlMs:         300000, CheckAgentCliUpdates: true, ShareCodexHistory: true, KeepComputerAwake: "off",
		AgentWorkspaceTrustEnabled:              true,
		AntigravityAccountSwitchRunningSessions: "ask",
		ClaudeAccountSwitchRunningSessions:      "ask",
		ShortcutOverrides:                       map[string][][]string{},
		TerminalShellArgs:                       "-l", AskBeforeClosingRunningTerminals: true, TerminalLightTheme: "hunklo", TerminalDarkTheme: "hunklo", TerminalShell: "",
		TerminalLimit:           0,
		TerminalScrollback:      10000,
		TerminalFont:            "SF Mono, Menlo, Monaco, monospace",
		TerminalSize:            14,
		TerminalWeight:          "500",
		TerminalLineHeight:      1.0,
		TerminalCursor:          "block",
		TerminalBlink:           true,
		TerminalGPU:             true,
		TerminalBoldBright:      true,
		TerminalInlineImages:    true,
		TerminalLigatures:       false,
		TerminalOptionAlt:       true,
		TerminalCopySelect:      false,
		TerminalRightPaste:      false,
		TerminalFocusMouse:      false,
		TerminalClipboard:       false,
		TerminalTheme:           "match",
		TerminalInactiveOpacity: 1,
		TerminalCursorOpacity:   1,
		TerminalDarkColors:      "{}",
		TerminalLightColors:     "{}",
		TerminalShortcutPolicy:  "hunklo-first",
		CleanupUnchangedDays:    1,
		CleanupInactiveDays:     30,
		CleanupAction:           "archive",
		CleanupKeepWhen:         "any-local-files",

		Provider:                 "",
		Mode:                     "auto",
		Effort:                   "medium",
		Worktree:                 false,
		Retry:                    true,
		TestCommand:              "",
		UILanguage:               "system",
		ThemeMode:                "system",
		DarkTheme:                "catppuccin-mocha",
		FrameMode:                "csd",
		ChatWidth:                "comfortable",
		EditorPreviewTabsEnabled: true,
		CtrlTabOrderMode:         "mru",
		ConfirmClosePinnedTab:    true,
		ReviewLayout:             "unified",
		GitFileDiffLayout:        "unified",
		DockLayout:               "unified",
		WrapLines:                false, EditorAutoSaveDelayMs: 1000, EditorWordWrap: true, MarkdownView: "Rich", CollapseUnchanged: false,
		CodeFontSize:         12,
		PushAfter:            false,
		CollapseViewed:       true,
		NotificationsEnabled: true,
		SuppressWhileFocused: true,
		NotifyBell:           true,
		NotifyChecks:         true,
		HostedReview:         ReviewPreferences{Sources: map[string]bool{}, Template: true, JiraCasing: "uppercase"},
		ShowAutomations:      true,
		BrowserZoom:          100, BrowserSearch: "Google", BrowserRouting: "hunklo", ChatLinkClickBehavior: "actions", TerminalMiddleClickBehavior: "open", BrowserLabels: true,
		AgentDashboard:     true,
		DashboardShowIdle:  false,
		NotificationSound:  "System Default",
		NotificationVolume: 80,
		WorkspaceStatuses:  "",
		NotifyApproval:     true,
		NotifyDone:         true,
		DefaultEditor:      "goland",
		Permissions: PermissionSettings{
			AllowedTools:    []string{},
			DisallowedTools: []string{},
			Rules:           []PermissionRule{},
		},
		MCPServers: []MCPServer{},
	}
}
