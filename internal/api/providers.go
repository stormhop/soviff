package api

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
)

type ProviderCheck struct {
	OK             bool     `json:"ok"`
	SignInRequired bool     `json:"signInRequired,omitempty"`
	Detail         string   `json:"detail"`
	Models         []string `json:"models"`
	Executable     string   `json:"executable,omitempty"`
}

const providerModelsLimit = 8 * 1024 * 1024
const providerErrorLimit = 64 * 1024

func loopbackProvider(p Provider) bool {
	if p.Kind != "openai-compatible" {
		return false
	}
	return loopbackURL(p.BaseURL)
}

func loopbackURL(base string) bool {
	u, err := url.Parse(base)
	if err != nil {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

func providerCredential(p Provider, configured []Provider, keys map[string]string, draftKey string) string {
	if draftKey != "" {
		return draftKey
	}
	for _, current := range configured {
		if current.ID != p.ID || current.Kind != p.Kind || current.BaseURL != p.BaseURL || current.KeyEnv != p.KeyEnv {
			continue
		}
		if key := keys[p.ID]; key != "" {
			return key
		}
		if p.KeyEnv != "" {
			return os.Getenv(p.KeyEnv)
		}
	}
	return ""
}

func providerModelsURL(base string) (string, error) {
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("Provider API base URL is invalid")
	}
	if u.Scheme != "https" && !(u.Scheme == "http" && loopbackURL(base)) {
		return "", errors.New("Use an HTTPS API base URL, or HTTP on localhost")
	}
	u.Path = strings.TrimRight(u.Path, "/") + "/models"
	return u.String(), nil
}

func (h *Harness) CheckProvider(parent context.Context, req AgentRequest) (ProviderCheck, error) {
	if len(req.Providers) != 1 {
		return ProviderCheck{}, errors.New("Choose one provider to check")
	}
	p := req.Providers[0]
	if strings.TrimSpace(p.ID) == "" || strings.TrimSpace(p.Name) == "" {
		return ProviderCheck{}, errors.New("Provider name and ID are required")
	}
	h.mu.Lock()
	if h.loadErr != nil {
		err := h.loadErr
		h.mu.Unlock()
		return ProviderCheck{}, err
	}
	configured := append([]Provider(nil), h.providers...)
	keys := make(map[string]string, len(h.keys))
	for id, key := range h.keys {
		keys[id] = key
	}
	h.mu.Unlock()

	if p.Kind == "codex" || p.Kind == "claude" {
		path, err := executable(p.Binary)
		if err != nil {
			return ProviderCheck{Detail: err.Error(), Models: []string{}}, nil
		}
		args := []string{"login", "status"}
		if p.Kind == "claude" {
			args = []string{"auth", "status", "--json"}
		}
		ctx, cancel := context.WithTimeout(parent, 8*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, path, args...)
		var output, diagnostic boundedProviderOutput
		cmd.Stdout = &output
		cmd.Stderr = &diagnostic
		cmd.WaitDelay = time.Second
		cmd.Env = cliEnvironment()
		runErr := cmd.Run()
		var claudeSignedIn *bool
		claudeStatusSupported := false
		if p.Kind == "claude" {
			claudeSignedIn, claudeStatusSupported = parseClaudeSignInStatus(output.data)
		}
		if runErr != nil {
			if ctx.Err() != nil {
				if parent.Err() != nil {
					return ProviderCheck{Detail: "The sign-in check was cancelled.", Models: []string{}, Executable: path}, nil
				}
				return ProviderCheck{Detail: fmt.Sprintf("%s sign-in check timed out. Verify the CLI version and sign-in.", p.Name), Models: []string{}, Executable: path}, nil
			}
			if p.Kind == "claude" && claudeStatusSupported && claudeSignedIn != nil && !*claudeSignedIn {
				return ProviderCheck{SignInRequired: true, Detail: "Claude Code is not signed in. Run claude auth login and check again.", Models: []string{}, Executable: path}, nil
			}
			if p.Kind == "codex" && (strings.EqualFold(strings.TrimSpace(string(output.data)), "Not logged in") || strings.EqualFold(strings.TrimSpace(string(diagnostic.data)), "Not logged in")) {
				return ProviderCheck{SignInRequired: true, Detail: "Codex CLI is not signed in. Run codex login and check again.", Models: []string{}, Executable: path}, nil
			}
			return ProviderCheck{Detail: fmt.Sprintf("%s sign-in check failed. Verify the CLI version and sign-in.", p.Name), Models: []string{}, Executable: path}, nil
		}
		if p.Kind == "claude" {
			if !claudeStatusSupported || claudeSignedIn == nil {
				return ProviderCheck{Detail: "Claude Code returned an unsupported sign-in status. Update the CLI and check again.", Models: []string{}, Executable: path}, nil
			}
			if !*claudeSignedIn {
				return ProviderCheck{SignInRequired: true, Detail: "Claude Code is not signed in. Run claude auth login and check again.", Models: []string{}, Executable: path}, nil
			}
		}
		return ProviderCheck{OK: true, Detail: fmt.Sprintf("%s sign-in check succeeded.", p.Name), Models: []string{}, Executable: path}, nil
	}
	if p.Kind != "openai" && p.Kind != "openai-compatible" && p.Kind != "anthropic" {
		return ProviderCheck{}, errors.New("Unknown provider kind")
	}
	key := providerCredential(p, configured, keys, req.Keys[p.ID])
	return discoverAPIModelPages(parent, p, key)
}

func (h *Harness) Models(parent context.Context, req AgentRequest) (ProviderCheck, error) {
	if len(req.Providers) > 1 {
		return ProviderCheck{}, errors.New("Choose one provider to load models")
	}
	h.mu.Lock()
	if h.loadErr != nil {
		err := h.loadErr
		h.mu.Unlock()
		return ProviderCheck{}, err
	}
	configured := append([]Provider(nil), h.providers...)
	keys := make(map[string]string, len(h.keys))
	for id, key := range h.keys {
		keys[id] = key
	}
	if len(req.Providers) == 0 && strings.TrimSpace(req.Provider) != "" {
		for _, configuredProvider := range configured {
			if configuredProvider.ID == req.Provider {
				req.Providers = []Provider{configuredProvider}
				break
			}
		}
	}
	if len(req.Providers) == 1 && strings.TrimSpace(req.Providers[0].Kind) == "" {
		for _, configuredProvider := range configured {
			if configuredProvider.ID == req.Providers[0].ID && req.Providers[0].ID != "" {
				req.Providers = []Provider{configuredProvider}
				break
			}
		}
	}
	h.mu.Unlock()
	if len(req.Providers) != 1 {
		return ProviderCheck{}, errors.New("Choose one configured provider to load models")
	}
	p := req.Providers[0]
	if strings.TrimSpace(p.ID) == "" || strings.TrimSpace(p.Name) == "" {
		return ProviderCheck{}, errors.New("Provider name and ID are required")
	}
	switch p.Kind {
	case "codex":
		return discoverCodexModels(parent, p)
	case "claude":
		return discoverClaudeModels(parent, p)
	case "openai", "openai-compatible", "anthropic":
		return discoverAPIModelPages(parent, p, providerCredential(p, configured, keys, req.Keys[p.ID]))
	default:
		return ProviderCheck{}, errors.New("Unknown provider kind")
	}
}

type providerRPCMessage struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Result json.RawMessage `json:"result"`
	Error  json.RawMessage `json:"error"`
}

type providerCLIProcess struct {
	cmd   *exec.Cmd
	stdin io.WriteCloser
	lines *bufio.Scanner
}

func startModelCLI(ctx context.Context, path string, args ...string) (*providerCLIProcess, error) {
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Env = cliEnvironment()
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = time.Second
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		stdin.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		stdin.Close()
		stdout.Close()
		return nil, err
	}
	lines := bufio.NewScanner(stdout)
	lines.Buffer(make([]byte, 64*1024), providerModelsLimit)
	return &providerCLIProcess{cmd: cmd, stdin: stdin, lines: lines}, nil
}

func (p *providerCLIProcess) stop() {
	_ = p.stdin.Close()
	_ = p.cmd.Cancel()
	_ = p.cmd.Wait()
}

func discoverCodexModels(parent context.Context, p Provider) (ProviderCheck, error) {
	path, err := executable(p.Binary)
	if err != nil {
		return ProviderCheck{Detail: err.Error(), Models: []string{}}, nil
	}
	ctx, cancel := context.WithTimeout(parent, 12*time.Second)
	defer cancel()
	process, err := startModelCLI(ctx, path, "app-server")
	if err != nil {
		return ProviderCheck{Detail: "Unable to start Codex app-server model discovery.", Models: []string{}, Executable: path}, nil
	}
	defer process.stop()
	reader := process.lines
	write := func(value any) error {
		b, marshalErr := json.Marshal(value)
		if marshalErr != nil {
			return marshalErr
		}
		b = append(b, '\n')
		_, writeErr := process.stdin.Write(b)
		return writeErr
	}
	readResponse := func(id int) (json.RawMessage, error) {
		for reader.Scan() {
			line := reader.Bytes()
			var message providerRPCMessage
			if json.Unmarshal(line, &message) != nil || len(message.ID) == 0 {
				continue
			}
			var received int
			if json.Unmarshal(message.ID, &received) != nil || received != id {
				continue
			}
			if len(message.Error) > 0 && string(message.Error) != "null" {
				return nil, errors.New("Codex app-server rejected model discovery")
			}
			return message.Result, nil
		}
		if reader.Err() != nil {
			return nil, reader.Err()
		}
		return nil, io.EOF
	}
	if err := write(map[string]any{"id": 1, "method": "initialize", "params": map[string]any{"clientInfo": map[string]string{"name": "hunklo", "title": "Hunklo", "version": "1"}}}); err != nil {
		return ProviderCheck{Detail: "Unable to initialize Codex model discovery.", Models: []string{}, Executable: path}, nil
	}
	if _, err := readResponse(1); err != nil {
		return providerCLIResult(ctx, parent, p.Name, path, "Codex app-server model discovery failed. Verify the CLI version and sign-in.")
	}
	if err := write(map[string]any{"method": "initialized", "params": map[string]any{}}); err != nil {
		return ProviderCheck{Detail: "Unable to initialize Codex model discovery.", Models: []string{}, Executable: path}, nil
	}
	models := []string{}
	seen := map[string]bool{}
	cursor := ""
	seenCursor := map[string]bool{}
	for page := 0; page < 20; page++ {
		params := map[string]any{"limit": 100}
		if cursor != "" {
			params["cursor"] = cursor
		}
		id := page + 2
		if err := write(map[string]any{"id": id, "method": "model/list", "params": params}); err != nil {
			return ProviderCheck{Detail: "Codex app-server model discovery failed.", Models: []string{}, Executable: path}, nil
		}
		result, readErr := readResponse(id)
		if readErr != nil {
			return providerCLIResult(ctx, parent, p.Name, path, "Codex app-server model discovery failed. Verify the CLI version and sign-in.")
		}
		type modelEntry struct {
			ID         string `json:"id"`
			Model      string `json:"model"`
			Slug       string `json:"slug"`
			Hidden     bool   `json:"hidden"`
			IsHidden   bool   `json:"isHidden"`
			Visibility string `json:"visibility"`
		}
		var catalog struct {
			Models          []modelEntry `json:"data"`
			Items           []modelEntry `json:"models"`
			NextCursor      string       `json:"nextCursor"`
			NextCursorSnake string       `json:"next_cursor"`
		}
		if json.Unmarshal(result, &catalog) != nil {
			return ProviderCheck{Detail: "Codex returned an unsupported model list.", Models: []string{}, Executable: path}, nil
		}
		for _, entry := range append(catalog.Models, catalog.Items...) {
			if entry.Hidden || entry.IsHidden || strings.EqualFold(entry.Visibility, "hidden") {
				continue
			}
			model := strings.TrimSpace(entry.Model)
			if model == "" {
				model = strings.TrimSpace(entry.ID)
			}
			if model == "" {
				model = strings.TrimSpace(entry.Slug)
			}
			if model != "" && !seen[model] {
				models = append(models, model)
				seen[model] = true
			}
		}
		cursor = catalog.NextCursor
		if cursor == "" {
			cursor = catalog.NextCursorSnake
		}
		if cursor == "" || seenCursor[cursor] {
			break
		}
		seenCursor[cursor] = true
		if page == 19 {
			return ProviderCheck{Detail: "Codex model list exceeded the 20 page discovery limit.", Models: models, Executable: path}, nil
		}
	}
	return ProviderCheck{OK: true, Detail: fmt.Sprintf("Found %d models in Codex CLI.", len(models)), Models: models, Executable: path}, nil
}

func discoverClaudeModels(parent context.Context, p Provider) (ProviderCheck, error) {
	path, err := executable(p.Binary)
	if err != nil {
		return ProviderCheck{Detail: err.Error(), Models: []string{}}, nil
	}
	ctx, cancel := context.WithTimeout(parent, 12*time.Second)
	defer cancel()
	process, err := startModelCLI(ctx, path, "--output-format", "stream-json", "--verbose", "--system-prompt", "", "--tools", "", "--input-format", "stream-json")
	if err != nil {
		return ProviderCheck{Detail: "Unable to start Claude model discovery.", Models: []string{}, Executable: path}, nil
	}
	defer process.stop()
	request := map[string]any{"type": "control_request", "request_id": "hunklo-model-discovery", "request": map[string]any{"subtype": "initialize", "hooks": nil}}
	b, _ := json.Marshal(request)
	b = append(b, '\n')
	if _, err := process.stdin.Write(b); err != nil {
		return ProviderCheck{Detail: "Claude model discovery failed. Verify the CLI version and sign-in.", Models: []string{}, Executable: path}, nil
	}
	scanner := process.lines
	for scanner.Scan() {
		var event struct {
			Type     string `json:"type"`
			Response struct {
				Subtype   string `json:"subtype"`
				RequestID string `json:"request_id"`
				Error     string `json:"error"`
				Response  struct {
					Models []struct {
						Value string `json:"value"`
						ID    string `json:"id"`
					} `json:"models"`
				} `json:"response"`
			} `json:"response"`
		}
		if json.Unmarshal(scanner.Bytes(), &event) != nil {
			continue
		}
		if event.Type != "control_response" || event.Response.RequestID != "hunklo-model-discovery" {
			continue
		}
		if event.Response.Subtype == "error" || event.Response.Error != "" {
			return ProviderCheck{Detail: "Claude rejected model discovery. Verify the CLI version and sign-in.", Models: []string{}, Executable: path}, nil
		}
		models := []string{}
		seen := map[string]bool{}
		for _, entry := range event.Response.Response.Models {
			model := strings.TrimSpace(entry.Value)
			if model == "" {
				model = strings.TrimSpace(entry.ID)
			}
			if model != "" && !seen[model] {
				models = append(models, model)
				seen[model] = true
			}
		}
		return ProviderCheck{OK: true, Detail: fmt.Sprintf("Found %d models in Claude Code.", len(models)), Models: models, Executable: path}, nil
	}
	return providerCLIResult(ctx, parent, p.Name, path, "Claude model discovery failed. Verify the CLI version and sign-in.")
}

func providerCLIResult(ctx context.Context, parent context.Context, name, path, failure string) (ProviderCheck, error) {
	if parent.Err() != nil {
		return ProviderCheck{Detail: "Model discovery was cancelled.", Models: []string{}, Executable: path}, nil
	}
	if ctx.Err() != nil {
		return ProviderCheck{Detail: name + " model discovery timed out.", Models: []string{}, Executable: path}, nil
	}
	return ProviderCheck{Detail: failure, Models: []string{}, Executable: path}, nil
}

func parseClaudeSignInStatus(data []byte) (*bool, bool) {
	if len(data) == 0 {
		return nil, false
	}
	var status struct {
		LoggedIn   *bool `json:"loggedIn"`
		IsLoggedIn *bool `json:"isLoggedIn"`
	}
	if json.Unmarshal(data, &status) != nil {
		return nil, false
	}
	if status.LoggedIn != nil {
		return status.LoggedIn, true
	}
	if status.IsLoggedIn != nil {
		return status.IsLoggedIn, true
	}
	return nil, false
}

type boundedProviderOutput struct {
	data []byte
}

func (o *boundedProviderOutput) Write(data []byte) (int, error) {
	if len(o.data)+len(data) > 64*1024 {
		return 0, errors.New("CLI status output exceeds 64 KB")
	}
	o.data = append(o.data, data...)
	return len(data), nil
}

func providerErrorMessage(body []byte, secret string) string {
	var result struct {
		Error json.RawMessage `json:"error"`
	}
	if json.Unmarshal(body, &result) != nil || len(result.Error) == 0 {
		return "The provider rejected the connection."
	}
	var detail struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(result.Error, &detail) == nil && detail.Message != "" {
		return safeProviderError(detail.Message, secret)
	}
	var text string
	if json.Unmarshal(result.Error, &text) == nil && text != "" {
		return safeProviderError(text, secret)
	}
	return "The provider rejected the connection."
}

func safeProviderError(message, secret string) string {
	message = strings.TrimSpace(strings.ReplaceAll(message, "\x00", ""))
	if secret != "" {
		message = strings.ReplaceAll(message, secret, "[redacted]")
	}
	if len(message) > 300 {
		message = message[:300] + "…"
	}
	return message
}
