package api

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

const appSettingsKey = "app"

var settingNamePattern = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

func sanitizeAppSettings(s AppSettings) AppSettings {
	def := model.DefaultAppSettings()
	switch s.Mode {
	case "plan", "ask", "auto", "full":
	default:
		s.Mode = def.Mode
	}
	if len(s.Effort) > 100 || !settingNamePattern.MatchString(s.Effort) {
		s.Effort = def.Effort
	}
	switch s.ThemeMode {
	case "dark", "light", "system":
	default:
		s.ThemeMode = def.ThemeMode
	}
	if s.FrameMode != "csd" && s.FrameMode != "system" {
		s.FrameMode = def.FrameMode
	}
	if s.ReviewLayout != "split" && s.ReviewLayout != "unified" {
		s.ReviewLayout = def.ReviewLayout
	}
	if s.DockLayout != "split" && s.DockLayout != "unified" {
		s.DockLayout = def.DockLayout
	}
	if s.CodeFontSize < 10 || s.CodeFontSize > 18 {
		s.CodeFontSize = def.CodeFontSize
	}
	switch s.DefaultEditor {
	case "goland", "vscode", "zed", "cursor":
	default:
		s.DefaultEditor = def.DefaultEditor
	}
	if s.Permissions.AllowedTools == nil {
		s.Permissions.AllowedTools = []string{}
	}
	if s.Permissions.DisallowedTools == nil {
		s.Permissions.DisallowedTools = []string{}
	}
	if s.Permissions.Rules == nil {
		s.Permissions.Rules = []model.PermissionRule{}
	}
	if s.MCPServers == nil {
		s.MCPServers = []model.MCPServer{}
	}
	return s
}

func validateAppSettings(s AppSettings) error {
	if len(s.Permissions.AllowedTools) > 128 || len(s.Permissions.DisallowedTools) > 128 || len(s.Permissions.Rules) > 256 || len(s.MCPServers) > 64 {
		return errors.New("Settings contain too many permission entries or MCP servers")
	}
	for _, tools := range [][]string{s.Permissions.AllowedTools, s.Permissions.DisallowedTools} {
		for _, tool := range tools {
			if tool == "" || len(tool) > 100 || strings.ContainsAny(tool, "\r\n") {
				return errors.New("Tool names must contain 1 to 100 characters")
			}
		}
	}
	for _, rule := range s.Permissions.Rules {
		if rule.Tool == "" || len(rule.Tool) > 100 || len(rule.Pattern) > 500 || strings.ContainsAny(rule.Tool+rule.Pattern+rule.Provider+rule.Project, "\r\n") {
			return errors.New("Permission rules require a tool and a valid pattern")
		}
		if rule.Action != "allow" && rule.Action != "deny" && rule.Action != "ask" {
			return errors.New("Permission rule action must be allow, deny, or ask")
		}
		if rule.Scope != "project" && rule.Scope != "all" {
			return errors.New("Permission rule scope must be project or all")
		}
	}
	seen := map[string]bool{}
	for _, server := range s.MCPServers {
		if !settingNamePattern.MatchString(server.Name) || server.Command == "" || strings.ContainsAny(server.Command, "\r\n") || seen[server.Name] {
			return errors.New("MCP servers require unique names and commands")
		}
		seen[server.Name] = true
		if len(server.Args) > 128 || len(server.Env) > 128 {
			return errors.New("MCP server configuration is too large")
		}
		for _, arg := range server.Args {
			if len(arg) > 2048 || strings.ContainsAny(arg, "\r\n") {
				return errors.New("MCP arguments must be valid single-line values")
			}
		}
		for key, value := range server.Env {
			if !settingNamePattern.MatchString(key) || len(value) > 4096 || strings.ContainsAny(value, "\r\n") {
				return errors.New("MCP environment values must be valid single-line values")
			}
		}
	}
	return nil
}

func (a *API) GetSettings() (AppSettings, error) {
	settings := model.DefaultAppSettings()
	if a.Harness != nil && a.Harness.DB() != nil {
		raw, ok, err := a.Harness.DB().GetSetting(appSettingsKey)
		if err != nil {
			return settings, err
		}
		if ok && raw != "" {
			_ = json.Unmarshal([]byte(raw), &settings)
		}
		return sanitizeAppSettings(settings), nil
	}
	if a.Store != nil {
		if b, err := os.ReadFile(filepath.Join(a.Store.Dir, "settings.json")); err == nil {
			_ = json.Unmarshal(b, &settings)
		}
	}
	return sanitizeAppSettings(settings), nil
}

func (a *API) SetSettings(patch json.RawMessage) (AppSettings, error) {
	current, err := a.GetSettings()
	if err != nil {
		return current, err
	}
	if len(patch) > 0 {
		if err := json.Unmarshal(patch, &current); err != nil {
			return current, err
		}
	}
	current = sanitizeAppSettings(current)
	if err := validateAppSettings(current); err != nil {
		return current, err
	}
	raw, err := json.Marshal(current)
	if err != nil {
		return current, err
	}
	if a.Harness != nil && a.Harness.DB() != nil {
		if err := a.Harness.DB().SetSetting(appSettingsKey, string(raw)); err != nil {
			return current, err
		}
		return current, nil
	}
	if a.Store != nil {
		if err := a.Store.write("settings.json", current); err != nil {
			return current, err
		}
	}
	return current, nil
}
