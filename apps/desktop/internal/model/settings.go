package model

import (
	"path/filepath"
	"slices"
)

type AppSettings struct {
	Provider       string             `json:"provider"`
	Mode           string             `json:"mode"`
	Effort         string             `json:"effort"`
	Worktree       bool               `json:"worktree"`
	Retry          bool               `json:"retry"`
	TestCommand    string             `json:"testCommand,omitempty"`
	TestCommands   map[string]string  `json:"testCommands,omitempty"`
	ThemeMode      string             `json:"themeMode"`
	FrameMode      string             `json:"frameMode"`
	ReviewLayout   string             `json:"reviewLayout"`
	DockLayout     string             `json:"dockLayout"`
	WrapLines      bool               `json:"wrapLines"`
	CodeFontSize   int                `json:"codeFontSize"`
	PushAfter      bool               `json:"pushAfter"`
	CollapseViewed bool               `json:"collapseViewed"`
	NotifyApproval bool               `json:"notifyApproval"`
	NotifyDone     bool               `json:"notifyDone"`
	DefaultEditor  string             `json:"defaultEditor"`
	Permissions    PermissionSettings `json:"permissions"`
	MCPServers     []MCPServer        `json:"mcpServers"`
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
	return AppSettings{
		Provider:       "",
		Mode:           "auto",
		Effort:         "medium",
		Worktree:       false,
		Retry:          true,
		TestCommand:    "",
		ThemeMode:      "dark",
		FrameMode:      "csd",
		ReviewLayout:   "split",
		DockLayout:     "unified",
		WrapLines:      false,
		CodeFontSize:   12,
		PushAfter:      false,
		CollapseViewed: true,
		NotifyApproval: true,
		NotifyDone:     true,
		DefaultEditor:  "goland",
		Permissions: PermissionSettings{
			AllowedTools:    []string{},
			DisallowedTools: []string{},
			Rules:           []PermissionRule{},
		},
		MCPServers: []MCPServer{},
	}
}
