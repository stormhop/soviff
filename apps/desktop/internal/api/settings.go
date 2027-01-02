package api

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"io"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/kballard/go-shellquote"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

const appSettingsKey = "app"

var settingNamePattern = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

func sanitizeAppSettings(s AppSettings) AppSettings {
	def := model.DefaultAppSettings()
	if progress := s.Onboarding; progress != nil {
		progress.Step = min(5, max(0, progress.Step))
		if progress.Completed == nil {
			progress.Completed = []int{}
		}
	}
	if s.PromptCacheTtlMs != 3600000 {
		s.PromptCacheTtlMs = 300000
	}
	headerProviders := make([]string, 0, 3)
	for _, id := range s.HeaderProviders {
		if id != "" && !slices.Contains(s.HiddenStatusSegments, id) && !slices.Contains(headerProviders, id) {
			headerProviders = append(headerProviders, id)
			if len(headerProviders) == 3 {
				break
			}
		}
	}
	s.HeaderProviders = headerProviders
	if len(s.Spaces) == 0 {
		s.Spaces = []model.Space{{ID: model.DefaultSpaceID, Color: "neutral", Icon: "layers"}}
	}
	for i, space := range s.Spaces {
		if slices.ContainsFunc(spaceServices, func(service string) bool {
			return space.Accounts[service] != "" && space.PausedAccounts[service] != ""
		}) {
			paused := maps.Clone(space.PausedAccounts)
			maps.DeleteFunc(paused, func(service, _ string) bool { return space.Accounts[service] != "" })
			s.Spaces[i].PausedAccounts = paused
		}
	}
	if s.Teams == nil {
		s.Teams = def.Teams
	}
	if s.DisabledAgents == nil {
		s.DisabledAgents = def.DisabledAgents
	}
	if s.ShortcutOverrides == nil {
		s.ShortcutOverrides = def.ShortcutOverrides
	}
	if s.AgentDefaultArgs == nil {
		s.AgentDefaultArgs = def.AgentDefaultArgs
	}
	if s.AgentPermissionOverrides == nil {
		s.AgentPermissionOverrides = def.AgentPermissionOverrides
	}
	switch s.UILanguage {
	case "en", "ru", "system":
	default:
		s.UILanguage = def.UILanguage
	}
	switch s.ThemeMode {
	case "dark", "light", "system":
	default:
		s.ThemeMode = def.ThemeMode
	}
	if _, ok := model.LightThemes[s.LightTheme]; !ok {
		s.LightTheme = def.LightTheme
	}
	if _, ok := model.DarkThemes[s.DarkTheme]; !ok {
		s.DarkTheme = def.DarkTheme
	}
	if s.FrameMode != "csd" && s.FrameMode != "system" {
		s.FrameMode = def.FrameMode
	}
	if s.CtrlTabOrderMode != "visual" && s.CtrlTabOrderMode != "mru" {
		s.CtrlTabOrderMode = def.CtrlTabOrderMode
	}
	if !slices.Contains([]float64{0, 1, 2, 3, 4.5, 7, 21}, s.TerminalMinimumContrast) {
		s.TerminalMinimumContrast = def.TerminalMinimumContrast
	}
	switch s.TerminalDarkTheme {
	case "soviff", "dark", "catppuccin-mocha", "solarized":
	default:
		s.TerminalDarkTheme = def.TerminalDarkTheme
	}
	switch s.TerminalLightTheme {
	case "soviff", "solarized":
	default:
		s.TerminalLightTheme = def.TerminalLightTheme
	}
	if s.SourceControlGroupOrder != "staged-first" {
		s.SourceControlGroupOrder = def.SourceControlGroupOrder
	}
	if s.ChatWidth != "full" && s.ChatWidth != "wide" && s.ChatWidth != "comfortable" {
		s.ChatWidth = def.ChatWidth
	}
	if s.GitFileDiffLayout != "split" && s.GitFileDiffLayout != "unified" {
		s.GitFileDiffLayout = def.GitFileDiffLayout
	}
	if s.EditorAutoSaveDelayMs < 100 || s.EditorAutoSaveDelayMs > 60000 {
		s.EditorAutoSaveDelayMs = def.EditorAutoSaveDelayMs
	}
	switch s.MarkdownView {
	case "Rich", "Source", "Preview":
	default:
		s.MarkdownView = def.MarkdownView
	}
	if s.CodeFontSize < 10 || s.CodeFontSize > 18 {
		s.CodeFontSize = def.CodeFontSize
	}
	if s.UIFontSize < 10 || s.UIFontSize > 14 {
		s.UIFontSize = def.UIFontSize
	}
	if s.ChatFontSize < 10 || s.ChatFontSize > 18 {
		s.ChatFontSize = def.ChatFontSize
	}
	if s.TerminalMiddleClickBehavior == "" {
		s.TerminalMiddleClickBehavior = def.TerminalMiddleClickBehavior
	}
	if s.ChatLinkClickBehavior == "" {
		s.ChatLinkClickBehavior = def.ChatLinkClickBehavior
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
	for i := range s.MCPServers {
		s.MCPServers[i].Transport = s.MCPServers[i].NormalizedTransport()
		if s.MCPServers[i].Args == nil {
			s.MCPServers[i].Args = []string{}
		}
		if s.MCPServers[i].Env == nil {
			s.MCPServers[i].Env = map[string]string{}
		}
		if s.MCPServers[i].Headers == nil {
			s.MCPServers[i].Headers = map[string]string{}
		}
	}
	return s
}

var spaceServices = []string{"Jira", "GitLab", "GitHub"}

var permissionModes = []string{"ask", "accept-edits", "auto", "full-access"}

func validateSpaces(spaces []model.Space) error {
	if len(spaces) > 32 {
		return errors.New("Create up to 32 spaces")
	}
	ids, names := map[string]bool{}, map[string]bool{}
	for _, space := range spaces {
		name := strings.ToLower(strings.TrimSpace(space.Name))
		if space.ID == "" || ids[space.ID] {
			return errors.New("Each space needs a unique ID")
		}
		if name == "" && space.ID != model.DefaultSpaceID || utf8.RuneCountInString(space.Name) > 60 {
			return errors.New("Space names must be 1 to 60 characters")
		}
		if names[name] {
			return errors.New("Space names must be different")
		}
		if space.PermissionMode != "" && !slices.Contains(permissionModes, space.PermissionMode) {
			return errors.New("Unknown agent permission mode")
		}
		if !slices.Contains([]string{"", "attention", "off"}, space.Notifications) {
			return errors.New("Unknown notification option")
		}
		for _, accounts := range []map[string]string{space.Accounts, space.PausedAccounts} {
			for provider, account := range accounts {
				if !slices.Contains(spaceServices, provider) || account == "" || provider == "Jira" && account == cliAccount {
					return errors.New("Invalid space account")
				}
			}
		}
		for _, flags := range []map[string]bool{space.AgentWrites, space.MutedEvents} {
			for provider := range flags {
				if !slices.Contains(spaceServices, provider) {
					return errors.New("Invalid space account")
				}
			}
		}
		ids[space.ID], names[name] = true, true
	}
	return nil
}

func validateSpaceLooks(before, after []model.Space) error {
	looks := map[[2]string]int{}
	for _, space := range after {
		looks[[2]string{space.Icon, space.Color}]++
	}
	for _, space := range after {
		if space.ID == model.DefaultSpaceID || space.Icon == "" || space.Color == "" || looks[[2]string{space.Icon, space.Color}] < 2 {
			continue
		}
		if !slices.ContainsFunc(before, func(old model.Space) bool {
			return old.ID == space.ID && old.Icon == space.Icon && old.Color == space.Color
		}) {
			return errors.New("Another space already has this icon and color")
		}
	}
	return nil
}

func validateAppSettings(s AppSettings) error {
	if !slices.Contains([]string{"actions", "open", "none"}, s.ChatLinkClickBehavior) || !slices.Contains([]string{"actions", "open", "none"}, s.TerminalMiddleClickBehavior) {
		return errors.New("Unknown chat link click behavior")
	}
	if s.MaximumParallelWorkers < 1 || s.MaximumParallelWorkers > 64 {
		return errors.New("Maximum parallel workers must be between 1 and 64")
	}
	if s.NestedWorkerMaxDepth < 1 || s.NestedWorkerMaxDepth > 64 {
		return errors.New("Nested worker depth must be between 1 and 64")
	}
	if s.NotificationVolume < 0 || s.NotificationVolume > 100 {
		return errors.New("Notification volume must be between 0 and 100")
	}
	if _, err := terminalShellArguments(s.TerminalShellArgs); err != nil {
		return errors.New("Invalid shell arguments")
	}
	if s.TerminalShell != "" && !filepath.IsAbs(s.TerminalShell) {
		return errors.New("Enter an absolute shell path")
	}
	if s.TerminalLimit < 0 || s.TerminalLimit > 4096 || s.TerminalScrollback < 1 || s.TerminalScrollback > 100000 || s.TerminalSize < 6 || s.TerminalSize > 96 || s.TerminalLineHeight < 1 || s.TerminalLineHeight > 4 || s.TerminalCursorOpacity < 0 || s.TerminalCursorOpacity > 1 || s.TerminalInactiveOpacity < 0.1 || s.TerminalInactiveOpacity > 1 {
		return errors.New("Terminal setting is outside the supported range")
	}
	for _, v := range []string{s.TerminalDarkColors, s.TerminalLightColors} {
		var colors map[string]string
		if json.Unmarshal([]byte(v), &colors) != nil || colors == nil {
			return errors.New("Enter a JSON object of terminal colors")
		}
	}

	if err := validateSpaces(s.Spaces); err != nil {
		return err
	}
	if !slices.Contains(permissionModes, s.AgentPermissionDefault) {
		return errors.New("Unknown agent permission mode")
	}
	for _, mode := range s.AgentPermissionOverrides {
		if mode != "" && mode != "own" && !slices.Contains(permissionModes, mode) {
			return errors.New("Unknown permission override")
		}
	}
	if s.CleanupInactiveDays < 1 || s.CleanupInactiveDays > 3650 {
		return errors.New("Cleanup interval must be between 1 and 3650 days")
	}
	if !slices.Contains([]string{"off", "agent", "on"}, s.KeepComputerAwake) || !slices.Contains([]string{"soviff-first", "terminal-first"}, s.TerminalShortcutPolicy) {
		return errors.New("Unknown settings option")
	}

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
		if rule.Source == model.UserRule && (rule.Action != "deny" || strings.TrimSpace(rule.Pattern) == "" || strings.ContainsAny(rule.Pattern, "(),") || (rule.Tool != "Bash" && rule.Tool != "Write")) {
			return errors.New("Agent rules need a command or file pattern without commas or parentheses")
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
		if err := validateMCPServer(server, seen); err != nil {
			return err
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
	return a.updateSettings(func(AppSettings) (json.RawMessage, error) { return patch, nil })
}

func (a *API) lockSettings() func() {
	a.settingsMu.Lock()
	if a.Harness == nil {
		return a.settingsMu.Unlock
	}
	a.Harness.settingsMu.Lock()
	return func() {
		a.Harness.settingsMu.Unlock()
		a.settingsMu.Unlock()
	}
}

func (a *API) updateSettings(change func(AppSettings) (json.RawMessage, error)) (AppSettings, error) {
	defer a.lockSettings()()
	current, err := a.GetSettings()
	if err != nil {
		return current, err
	}
	patch, err := change(current)
	if err != nil {
		return current, err
	}
	if current, err = a.GetSettings(); err != nil {
		return current, err
	}
	previousCLIUpdates := current.CheckAgentCliUpdates
	previousSpaces := slices.Clone(current.Spaces)
	if len(patch) > 0 {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(patch, &fields); err != nil {
			return current, err
		}
		if fields["provider"] != nil && fields["automaticAgent"] == nil {
			current.AutomaticAgent = false
		}
		if fields["shortcutOverrides"] != nil {
			current.ShortcutOverrides = map[string][][]string{}
		}
		if fields["spaces"] != nil {
			current.Spaces = nil
		}
		if fields["mcpServers"] != nil {
			current.MCPServers = nil
		}
		previousRules := current.Permissions.Rules
		if fields["permissions"] != nil {
			current.Permissions.Rules = nil
		}
		if fields["agentPermissionOverrides"] != nil {
			current.AgentPermissionOverrides = map[string]string{}
		}
		if fields["agentDefaultArgs"] != nil {
			current.AgentDefaultArgs = map[string]string{}
		}
		if fields["teams"] != nil || fields["teamsVersion"] != nil || fields["defaultTeamId"] != nil {
			if err := applyTeamSettings(&current, fields); err != nil {
				return current, err
			}
			patch, err = json.Marshal(fields)
			if err != nil {
				return current, err
			}
		}
		if err := json.Unmarshal(patch, &current); err != nil {
			return current, err
		}
		if current.Permissions.Rules == nil {
			current.Permissions.Rules = previousRules
		}
		if fields["workspaceDirectory"] != nil {
			current.WorkspaceDirectory, err = worktreeDirectory(current.WorkspaceDirectory)
			if err != nil {
				return current, err
			}
		}
		if fields["branchPrefix"] != nil {
			if err := validateBranchPrefix("", current.BranchPrefix); err != nil {
				return current, err
			}
		}
	}
	for id, text := range current.AgentDefaultArgs {
		args, err := cleanAgentArguments(id, text)
		if err != nil {
			return current, err
		}
		current.AgentDefaultArgs[id] = shellquote.Join(args...)
	}
	current = sanitizeAppSettings(current)
	if err := validateAppSettings(current); err != nil {
		return current, err
	}
	if err := validateSpaceLooks(previousSpaces, current.Spaces); err != nil {
		return current, err
	}
	raw, err := json.Marshal(current)
	if err != nil {
		return current, err
	}
	if a.Harness != nil && a.Harness.DB() != nil {
		cleanup, err := a.spaceCleanup(previousSpaces, current.Spaces)
		if err != nil {
			return current, err
		}
		if err := a.Harness.DB().SaveSpaceSettings(appSettingsKey, string(raw), cleanup); err != nil {
			return current, err
		}
		a.Harness.mu.Lock()
		a.Harness.awakeMode = current.KeepComputerAwake
		a.Harness.syncAwakeLocked()
		a.Harness.mu.Unlock()
		if !current.PromptSuggestions {
			a.Harness.clearPromptSuggestions()
		}
		if previousCLIUpdates != current.CheckAgentCliUpdates {
			a.Harness.checkManagedCLIs()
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

func (h *Harness) installedAgentVersions(ctx context.Context) map[string]string {
	result := map[string]string{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	providers := []Provider{{ID: "codex", Kind: "codex", Binary: "codex"}, {ID: "claude", Kind: "claude", Binary: "claude"}}
	if h != nil {
		if p, ok := h.antigravityProvider(); ok {
			providers = append(providers, p)
		}
	}
	for _, p := range providers {
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
			defer cancel()
			path, err := h.agentExecutable(p)
			if err != nil {
				return
			}
			cmd := provider.CommandContext(ctx, path, "--version")
			hideCmdWindow(cmd)
			cmd.Env = h.providerCLIEnvironment(p, path)
			data, err := cmd.Output()
			if err == nil {
				mu.Lock()
				result[p.ID] = strings.TrimSpace(string(data))
				mu.Unlock()
			}
		})
	}
	wg.Wait()
	return result
}

func settingsCLI(route string) (map[string]any, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	exe := orchestration.Command()
	if route == "settings/cli/register" {
		if _, err = os.Stat(exe); err != nil {
			return nil, errors.New("The bundled Soviff CLI is unavailable")
		}
	}
	return settingsCLILink(route, exe, home, filepath.SplitList(os.Getenv("PATH")))
}

func (a *API) settingsProjectFiles(id string) (map[string]any, error) {
	if a.Harness == nil || a.Harness.DB() == nil {
		return nil, errors.New("Project catalog unavailable")
	}
	p, err := a.Harness.DB().Project(id)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(p.Path)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	configs := []string{}
	for _, name := range []string{".mcp.json", ".claude/mcp.json", ".cursor/mcp.json"} {
		if info, e := root.Stat(name); e == nil && info.Mode().IsRegular() {
			configs = append(configs, name)
		}
	}
	var yaml, filename string
	for _, name := range []string{"soviff.yaml"} {
		info, e := root.Stat(name)
		if os.IsNotExist(e) {
			continue
		}
		if e != nil {
			return nil, e
		}
		if !info.Mode().IsRegular() || info.Size() > 256<<10 {
			return nil, errors.New("Invalid project configuration file")
		}
		f, e := root.Open(name)
		if e != nil {
			return nil, e
		}
		b, e := io.ReadAll(io.LimitReader(f, 256<<10))
		f.Close()
		if e != nil {
			return nil, e
		}
		filename = name
		yaml = string(b)
		break
	}
	return map[string]any{"yaml": yaml, "filename": filename, "configs": configs}, nil
}

func validateMCPServer(server model.MCPServer, seen map[string]bool) error {
	if !settingNamePattern.MatchString(server.Name) || (seen != nil && seen[server.Name]) {
		return errors.New("MCP servers require unique names")
	}
	if seen != nil {
		seen[server.Name] = true
	}
	transport := server.NormalizedTransport()
	switch transport {
	case "http", "sse":
		parsed, err := url.Parse(strings.TrimSpace(server.URL))
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || len(server.URL) > 2048 || strings.ContainsAny(server.URL, "\r\n") {
			return errors.New("Remote MCP servers require a valid HTTP or HTTPS URL")
		}
		if len(server.Headers) > 64 {
			return errors.New("MCP server configuration is too large")
		}
		for key, value := range server.Headers {
			if !settingNamePattern.MatchString(key) || len(value) > 4096 || strings.ContainsAny(value, "\r\n") {
				return errors.New("MCP header values must be valid single-line values")
			}
		}
	case "stdio":
		if strings.TrimSpace(server.Command) == "" || strings.ContainsAny(server.Command, "\r\n") {
			return errors.New("MCP servers require unique names and commands")
		}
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
	default:
		return errors.New("Unknown MCP transport")
	}
	return nil
}

func cleanAgentArguments(agent, text string) ([]string, error) {
	words, err := shellquote.Split(text)
	if err != nil {
		return nil, err
	}
	var kept []string
	for i := 0; i < len(words); i++ {
		word := words[i]
		name, value, inline := strings.Cut(word, "=")
		if agent == "codex" && len(word) > 2 && (word[:2] == "-a" || word[:2] == "-s" || word[:2] == "-c") {
			name, value, inline = word[:2], strings.TrimPrefix(word[2:], "="), true
		}
		if slices.Contains([]string{"--model", "-m", "--effort", "--profile", "--add-dir", "--append-system-prompt"}, name) && !inline && i+1 < len(words) {
			kept = append(kept, word, words[i+1])
			i++
			continue
		}
		switch name {
		case "--full-auto", "--yolo", "--not-so-yolo", "--dangerously-bypass-approvals-and-sandbox", "--dangerously-skip-permissions", "--allow-dangerously-skip-permissions":
			continue
		case "-s", "--sandbox", "-a", "--ask-for-approval", "--permission-mode", "--permission-prompt-tool", "--permission-prompts":
			if !inline && i+1 < len(words) {
				i++
			}
			continue
		case "--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools":
			for !inline && i+1 < len(words) && !strings.HasPrefix(words[i+1], "-") {
				i++
			}
			continue
		case "-c", "--config":
			if agent == "claude" && name == "-c" {
				kept = append(kept, word)
				continue
			}
			if !inline && i+1 < len(words) {
				value = words[i+1]
			}
			root, _, _ := strings.Cut(strings.TrimSpace(value), "=")
			root, _, _ = strings.Cut(root, ".")
			switch strings.Trim(strings.TrimSpace(root), "\"'") {
			case "approval_policy", "sandbox_mode", "approvals_reviewer", "sandbox_workspace_write":
				if !inline && i+1 < len(words) {
					i++
				}
				continue
			}
		}
		kept = append(kept, word)
	}
	return kept, nil
}
