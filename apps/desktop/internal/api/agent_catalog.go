package api

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/kballard/go-shellquote"
)

var codingAgents = []Provider{
	{ID: "codex", Name: "Codex", Kind: "codex", Binary: "codex"},
	{ID: "claude", Name: "Claude", Kind: "claude", Binary: "claude"},
	{ID: "antigravity", Effort: "medium", Name: "Antigravity", Kind: "acp", Binary: "agy", Args: []string{"acp"}, LoginArgs: []string{"acp", "--login"}},
	{ID: "cursor", Name: "Cursor", Kind: "acp", Binary: "cursor-agent", Args: []string{"acp"}, LoginArgs: []string{"login"}},
	{ID: "gemini", Name: "Gemini", Kind: "acp", Binary: "gemini", Args: []string{"--acp"}},
	{ID: "copilot", Name: "GitHub Copilot", Kind: "acp", Binary: "copilot", Args: []string{"--acp"}, LoginArgs: []string{"login"}},
	{ID: "grok", Name: "Grok", Kind: "acp", Binary: "grok", Args: []string{"agent", "stdio"}, LoginArgs: []string{"login"}},
	{ID: "kiro", Name: "Kiro", Kind: "acp", Binary: "kiro-cli", Args: []string{"acp"}, LoginArgs: []string{"login"}},
	{ID: "opencode", Name: "OpenCode", Kind: "acp", Binary: "opencode", Args: []string{"acp"}, LoginArgs: []string{"auth", "login"}},
	{ID: "pi", Name: "Pi", Kind: "acp", Binary: "pi-acp"},
	{ID: "muse", Name: "Muse", Kind: "acp", Binary: "muse", Args: []string{"acp"}, LoginArgs: []string{"login"}},
	{ID: "fx", Name: "fx", Kind: "acp", Binary: "fx", Args: []string{"acp"}, LoginArgs: []string{"login"}},
}

func localAgent(p Provider) bool {
	switch p.Kind {
	case "acp", "fake", "claude", "codex":
		return true
	}
	return false
}

func decodeSavedAgents(raw []byte) ([]Provider, error) {
	var saved []struct {
		Provider
		Effort *string `json:"effort"`
	}
	if err := json.Unmarshal(raw, &saved); err != nil {
		return nil, err
	}
	list := make([]Provider, 0, len(saved))
	for _, entry := range saved {
		p := entry.Provider
		if entry.Effort != nil {
			p.Effort = *entry.Effort
		} else if isAntigravity(p) {
			p.Effort = "medium"
		}
		list = append(list, p)
	}
	return list, nil
}

func loadCodingAgents(saved []Provider) []Provider {
	list := slices.DeleteFunc(saved, func(p Provider) bool { return !localAgent(p) })
	for _, preset := range codingAgents {
		i := slices.IndexFunc(list, func(p Provider) bool {
			return p.ID == preset.ID || p.Kind == preset.Kind && filepath.Base(p.Binary) == preset.Binary || preset.ID == "antigravity" && isAntigravity(p)
		})
		if i == -1 {
			list = append(list, preset)
		} else if list[i].Name == "Claude Code" || list[i].Name == "Muse Code" || list[i].Name == "Codex CLI" || list[i].Name == "Google Antigravity" || list[i].Name == "Gemini CLI" || list[i].Name == "Kiro CLI" {
			list[i].Name = preset.Name
		}
	}
	return list
}

func validateCodingAgents(req AgentRequest, route string) error {
	if len(req.Keys) > 0 || slices.ContainsFunc(req.Providers, func(p Provider) bool {
		idOnly := route == "agent/models" && p.Kind == "" && p.ID != ""
		return (!idOnly && !localAgent(p)) || p.KeyEnv != "" || p.BaseURL != ""
	}) {
		return errors.New("Choose an installed coding agent")
	}
	return nil
}

func (h *Harness) updateAgent(id string, raw json.RawMessage) error {
	var patch struct {
		Binary          *string
		Model           *string
		Effort          *string
		AddArgument     *string
		RemoveArgument  *int
		EnvironmentText *string
	}
	if err := json.Unmarshal(raw, &patch); err != nil {
		return err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	list := slices.Clone(h.providers)
	i := slices.IndexFunc(list, func(p Provider) bool { return p.ID == id && localAgent(p) })
	if i < 0 {
		return errors.New("Choose a coding agent")
	}
	p := &list[i]
	if patch.Binary != nil {
		path := strings.TrimSpace(*patch.Binary)
		if path == "" {
			return errors.New("Enter an executable name or path")
		}
		p.Binary = path
	}
	if patch.Model != nil {
		p.Model = *patch.Model
	}
	if patch.Effort != nil {
		p.Effort = *patch.Effort
	}
	if patch.AddArgument != nil || patch.RemoveArgument != nil {
		args := slices.Clone(p.ExtraArgs)
		if args == nil {
			args, _ = shellquote.Split(h.appSettingsLocked().AgentDefaultArgs[id])
		}
		if patch.RemoveArgument != nil {
			index := *patch.RemoveArgument
			if index < 0 || index >= len(args) {
				return errors.New("Launch arguments changed. Refresh and retry")
			}
			args = slices.Delete(args, index, index+1)
		}
		if patch.AddArgument != nil {
			words, err := shellquote.Split(*patch.AddArgument)
			if err != nil {
				return err
			}
			args = append(args, words...)
		}
		if p.Kind == "codex" || p.Kind == "claude" || isAntigravity(*p) {
			clean, err := cleanAgentArguments(p.Kind, shellquote.Join(args...))
			if err != nil || !slices.Equal(clean, args) {
				return errors.New("Choose the permission mode in Permissions")
			}
		}
		p.ExtraArgs = append([]string{}, args...)
	}
	if patch.EnvironmentText != nil {
		words, err := shellquote.Split(*patch.EnvironmentText)
		if err != nil {
			return err
		}
		env := make(map[string]string, len(words))
		for _, word := range words {
			name, value, ok := strings.Cut(word, "=")
			if !ok || !envName.MatchString(name) {
				return errors.New("Enter environment variables as NAME=value")
			}
			env[name] = value
		}
		p.Env = env
	}
	if err := h.store.write("agent-providers.json", list); err != nil {
		return err
	}
	h.providers = list
	return nil
}

var envName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
