package model

import (
	"path/filepath"
	"runtime"
	"slices"
)

type ReviewPreferences struct {
	Draft      bool   `json:"draft"`
	Open       bool   `json:"open"`
	Template   bool   `json:"template"`
	JiraCasing string `json:"jiraCasing"`
}
type TeamRole struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Effort   string `json:"effort,omitempty"`
}

type Team struct {
	ID                string    `json:"id"`
	Version           int       `json:"version"`
	Name              string    `json:"name"`
	Coordinator       TeamRole  `json:"coordinator"`
	Implementation    TeamRole  `json:"implementation"`
	Review            *TeamRole `json:"review,omitempty"`
	FinalReview       bool      `json:"finalReview,omitempty"`
	AdaptiveEffort    bool      `json:"adaptiveEffort,omitempty"`
	MaxParallel       int       `json:"maxParallel"`
	ReadOnly          bool      `json:"readOnly,omitempty"`
	SeparateWorktrees bool      `json:"separateWorktrees"`
}

type AppSettings = GlobalSettings

type Space struct {
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Color          string            `json:"color"`
	Icon           string            `json:"icon"`
	Provider       string            `json:"provider,omitempty"`
	PermissionMode string            `json:"permissionMode,omitempty"`
	Notifications  string            `json:"notifications,omitempty"`
	Accounts       map[string]string `json:"accounts,omitempty"`
	PausedAccounts map[string]string `json:"pausedAccounts,omitempty"`
	AgentWrites    map[string]bool   `json:"agentWrites,omitempty"`
	MutedEvents    map[string]bool   `json:"mutedEvents,omitempty"`
}

const DefaultSpaceID = "default"

type OnboardingProgress struct {
	Step      int   `json:"step"`
	Done      bool  `json:"done"`
	Completed []int `json:"completed"`
}

type GlobalSettings struct {
	Onboarding                       *OnboardingProgress   `json:"onboarding,omitempty"`
	PollClaudeUsage                  bool                  `json:"pollClaudeUsage"`
	HiddenStatusSegments             []string              `json:"hiddenStatusSegments"`
	HeaderProviders                  []string              `json:"headerProviders"`
	UsageDetailed                    bool                  `json:"usageDetailed"`
	UsageRemaining                   bool                  `json:"usageRemaining"`
	PromptCacheTimerEnabled          bool                  `json:"promptCacheTimerEnabled"`
	PromptCacheTtlMs                 int                   `json:"promptCacheTtlMs"`
	CheckAgentCliUpdates             bool                  `json:"checkAgentCliUpdates"`
	ShareCodexHistory                bool                  `json:"shareCodexHistory"`
	TerminalShellArgs                string                `json:"terminalShellArgs"`
	AskBeforeClosingRunningTerminals bool                  `json:"askBeforeClosingRunningTerminals"`
	TerminalLightTheme               string                `json:"terminalLightTheme"`
	TerminalDarkTheme                string                `json:"terminalDarkTheme"`
	TerminalShell                    string                `json:"terminalShell"`
	TerminalLimit                    int                   `json:"terminalLimit"`
	TerminalScrollback               int                   `json:"terminalScrollback"`
	TerminalFont                     string                `json:"terminalFont"`
	TerminalSize                     int                   `json:"terminalSize"`
	TerminalWeight                   string                `json:"terminalWeight"`
	TerminalLineHeight               float64               `json:"terminalLineHeight"`
	TerminalCursor                   string                `json:"terminalCursor"`
	TerminalBlink                    bool                  `json:"terminalBlink"`
	TerminalGPU                      bool                  `json:"terminalGPU"`
	TerminalBoldBright               bool                  `json:"terminalBoldBright"`
	TerminalMinimumContrast          float64               `json:"terminalMinimumContrast"`
	TerminalInlineImages             bool                  `json:"terminalInlineImages"`
	TerminalLigatures                bool                  `json:"terminalLigatures"`
	TerminalOptionAlt                bool                  `json:"terminalOptionAlt"`
	TerminalCopySelect               bool                  `json:"terminalCopySelect"`
	TerminalRightPaste               bool                  `json:"terminalRightPaste"`
	TerminalFocusMouse               bool                  `json:"terminalFocusMouse"`
	TerminalClipboard                bool                  `json:"terminalClipboard"`
	TerminalTheme                    string                `json:"terminalTheme"`
	TerminalInactiveOpacity          float64               `json:"terminalInactiveOpacity"`
	TerminalCursorOpacity            float64               `json:"terminalCursorOpacity"`
	TerminalDarkColors               string                `json:"terminalDarkColors"`
	TerminalLightColors              string                `json:"terminalLightColors"`
	Teams                            []Team                `json:"teams"`
	TeamsVersion                     int                   `json:"teamsVersion"`
	DefaultTeamID                    string                `json:"defaultTeamId"`
	OrchestrationEnabled             bool                  `json:"orchestrationEnabled"`
	MaximumParallelWorkers           int                   `json:"maximumParallelWorkers"`
	NestedWorkerMaxDepth             int                   `json:"nestedWorkerMaxDepth"`
	OrchestrationAutoCloseWorkers    bool                  `json:"orchestrationAutoCloseWorkers"`
	WorkersInheritPermissions        bool                  `json:"workersInheritPermissions"`
	CoordinatorApprovals             bool                  `json:"coordinatorApprovals"`
	ChatQueueFollowups               bool                  `json:"chatQueueFollowups"`
	ChatSendWithModifier             bool                  `json:"chatSendWithModifier"`
	ChatAutoContinue                 bool                  `json:"chatAutoContinue"`
	SkipCodexResetConfirmation       bool                  `json:"skipCodexResetConfirmation"`
	AgentPermissionDefault           string                `json:"agentPermissionDefault"`
	AgentPermissionOverrides         map[string]string     `json:"agentPermissionOverrides"`
	AgentDefaultArgs                 map[string]string     `json:"agentDefaultArgs"`
	DisabledAgents                   []string              `json:"disabledAgents"`
	ChatWidth                        string                `json:"chatWidth"`
	GeneratedChatTitles              bool                  `json:"generatedChatTitles"`
	KeepComputerAwake                string                `json:"keepComputerAwake"`
	AgentWorkspaceTrustEnabled       bool                  `json:"agentWorkspaceTrustEnabled"`
	ShortcutOverrides                map[string][][]string `json:"shortcutOverrides"`
	TerminalShortcutPolicy           string                `json:"terminalShortcutPolicy"`
	AutoCleanup                      bool                  `json:"autoCleanup"`
	DeleteWorkspaceChats             bool                  `json:"deleteWorkspaceChats"`
	AlwaysForceDelete                bool                  `json:"alwaysForceDelete"`
	CleanupInactiveDays              int                   `json:"cleanupInactiveDays"`

	NewWorkspaceAgent     string `json:"newWorkspaceAgent,omitempty"`
	NewWorkspaceMode      string `json:"newWorkspaceMode,omitempty"`
	WorkspaceDirectory    string `json:"workspaceDirectory,omitempty"`
	DefaultWorktreeName   string `json:"defaultWorktreeName,omitempty"`
	BranchPrefix          string `json:"branchPrefix,omitempty"`
	KeepLocalMainUpToDate *bool  `json:"keepLocalMainUpToDate,omitempty"`

	TurnUndo                            bool               `json:"turnUndo"`
	PromptSuggestions                   bool               `json:"promptSuggestions"`
	VoiceMicrophone                     string             `json:"voiceMicrophone"`
	VoiceLanguage                       string             `json:"voiceLanguage"`
	VoiceWords                          string             `json:"voiceWords"`
	AutomaticAgent                      bool               `json:"automaticAgent"`
	Provider                            string             `json:"provider"`
	Retry                               bool               `json:"retry"`
	UILanguage                          string             `json:"uiLanguage"`
	ThemeMode                           string             `json:"themeMode"`
	LightTheme                          string             `json:"lightTheme"`
	DarkTheme                           string             `json:"darkTheme"`
	FrameMode                           string             `json:"frameMode"`
	GitFileDiffLayout                   string             `json:"gitFileDiffLayout"`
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
	UIFontSize                          int                `json:"uiFontSize"`
	ChatFontSize                        int                `json:"chatFontSize"`
	HostedReview                        ReviewPreferences  `json:"hostedReview"`
	CommitMessageRecipe                 string             `json:"commitMessageRecipe"`
	SourceControlGroupOrder             string             `json:"sourceControlGroupOrder"`
	SourceControlCompareAgainstUpstream bool               `json:"sourceControlCompareAgainstUpstream"`
	PushAfter                           bool               `json:"pushAfter"`
	NotificationsEnabled                bool               `json:"notificationsEnabled"`
	SuppressWhileFocused                bool               `json:"suppressWhileFocused"`
	NotifyBell                          bool               `json:"notifyBell"`
	NotifyChecks                        bool               `json:"notifyChecks"`
	NotifyServices                      bool               `json:"notifyServices"`
	TerminalMiddleClickBehavior         string             `json:"terminalMiddleClickBehavior"`
	ChatLinkClickBehavior               string             `json:"chatLinkClickBehavior"`
	NotificationSound                   string             `json:"notificationSound"`
	NotificationVolume                  int                `json:"notificationVolume"`
	Spaces                              []Space            `json:"spaces"`
	SpacesVersion                       int                `json:"spacesVersion"`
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
	Name      string            `json:"name"`
	Transport string            `json:"transport,omitempty"`
	Command   string            `json:"command,omitempty"`
	Args      []string          `json:"args,omitempty"`
	Env       map[string]string `json:"env,omitempty"`
	URL       string            `json:"url,omitempty"`
	Headers   map[string]string `json:"headers,omitempty"`
	Enabled   bool              `json:"enabled"`
}

func (m MCPServer) NormalizedTransport() string {
	switch m.Transport {
	case "http", "sse", "stdio":
		return m.Transport
	default:
		if m.URL != "" && m.Command == "" {
			return "http"
		}
		return "stdio"
	}
}

func (p PermissionSettings) Decision(provider, tool, target, project string) string {
	action, _, _ := p.Match(provider, tool, target, project)
	return action
}

func (p PermissionSettings) MatchAll(provider, tool string, targets []string, projects ...string) (string, PermissionRule, bool) {
	action, rule, matched := "", PermissionRule{}, len(targets) > 0
	for _, target := range targets {
		found := false
		for _, project := range projects {
			next, nextRule, ok := p.Match(provider, tool, target, project)
			if !ok {
				continue
			}
			if next == "deny" {
				return next, nextRule, true
			}
			if action == "" {
				action, rule = next, nextRule
			}
			found = true
			break
		}
		matched = matched && found
	}
	if !matched {
		return "", PermissionRule{}, false
	}
	return action, rule, true
}

func (p PermissionSettings) Match(provider, tool, target, project string) (string, PermissionRule, bool) {
	if slices.Contains(p.DisallowedTools, tool) {
		return "deny", PermissionRule{Tool: tool, Action: "deny", Scope: "all", Source: "disallowedTools"}, true
	}
	for _, rule := range p.Rules {
		if rule.Source == UserRule || rule.Tool != tool || (rule.Provider != "" && rule.Provider != provider) || (rule.Scope == "project" && filepath.Clean(rule.Project) != filepath.Clean(project)) {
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

func (s GlobalSettings) Space(id string) Space {
	for _, space := range s.Spaces {
		if id != "" && space.ID == id {
			return space
		}
	}
	return Space{}
}

func (s GlobalSettings) ForSpace(id string) GlobalSettings {
	space := s.Space(id)
	if space.Provider != "" && !slices.Contains(s.DisabledAgents, space.Provider) {
		s.Provider = space.Provider
	}
	if space.PermissionMode != "" {
		s.AgentPermissionDefault = space.PermissionMode
		s.AgentPermissionOverrides = map[string]string{}
	}
	switch space.Notifications {
	case "off":
		s.NotificationsEnabled = false
	case "attention":
		s.NotifyDone, s.NotifyChecks, s.NotifyBell = false, false, false
		s.NotifyServices = false
	}
	return s
}

func DefaultAppSettings() AppSettings {
	return DefaultGlobalSettings()
}

func DefaultGlobalSettings() GlobalSettings {
	args := "-l"
	if runtime.GOOS == "windows" {
		args = ""
	}
	return GlobalSettings{
		Spaces: []Space{},
		Teams:  []Team{}, MaximumParallelWorkers: 4, NestedWorkerMaxDepth: 4, OrchestrationAutoCloseWorkers: true, WorkersInheritPermissions: true, ChatQueueFollowups: true, ChatAutoContinue: true, GeneratedChatTitles: true,
		TurnUndo:                 true,
		PromptSuggestions:        true,
		VoiceMicrophone:          "default",
		VoiceLanguage:            "app",
		AgentPermissionDefault:   "full-access",
		AgentPermissionOverrides: map[string]string{},
		AgentDefaultArgs:         map[string]string{},
		DisabledAgents:           []string{},
		HeaderProviders:          []string{},
		PromptCacheTtlMs:         300000, CheckAgentCliUpdates: true, ShareCodexHistory: true, KeepComputerAwake: "off",
		AgentWorkspaceTrustEnabled: true,
		ShortcutOverrides:          map[string][][]string{},
		TerminalShellArgs:          args, AskBeforeClosingRunningTerminals: true, TerminalLightTheme: "soviff", TerminalDarkTheme: "soviff", TerminalShell: "",
		TerminalLimit:           0,
		TerminalScrollback:      10000,
		TerminalFont:            "IBM Plex Mono, SF Mono, Menlo, Monaco, monospace",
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
		TerminalShortcutPolicy:  "soviff-first",
		CleanupInactiveDays:     30,

		Provider:                 "",
		Retry:                    true,
		UILanguage:               "system",
		ThemeMode:                "system",
		LightTheme:               "light",
		DarkTheme:                "dark",
		FrameMode:                "csd",
		ChatWidth:                "comfortable",
		EditorPreviewTabsEnabled: true,
		CtrlTabOrderMode:         "mru",
		ConfirmClosePinnedTab:    true,
		GitFileDiffLayout:        "unified",
		WrapLines:                false, EditorAutoSaveDelayMs: 1000, EditorWordWrap: true, MarkdownView: "Rich", CollapseUnchanged: false,
		EditorFont:              "Menlo",
		CodeFontSize:            14,
		UIFontSize:              11,
		ChatFontSize:            12,
		PushAfter:               false,
		NotificationsEnabled:    true,
		SuppressWhileFocused:    true,
		NotifyBell:              true,
		NotifyChecks:            true,
		NotifyServices:          true,
		SourceControlGroupOrder: "changes-first",
		HostedReview:            ReviewPreferences{Template: true, JiraCasing: "uppercase"},
		ChatLinkClickBehavior:   "actions", TerminalMiddleClickBehavior: "open",
		NotificationSound:  "System Default",
		NotificationVolume: 80,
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
