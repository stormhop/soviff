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
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
)

func loginCommand(provider Provider) (string, []string, error) {
	var args []string
	switch provider.Kind {
	case "acp":
		if len(provider.LoginArgs) == 0 {
			return "", nil, errors.New("Use the authentication methods offered by the ACP agent")
		}
		args = provider.LoginArgs
	case "codex":
		args = []string{"login"}
	case "claude":
		args = []string{"auth", "login"}
	default:
		return "", nil, errors.New("Select Codex CLI or Claude Code to sign in")
	}
	binary, err := executable(provider.Binary)
	if err != nil {
		return "", nil, err
	}
	binary, err = filepath.Abs(binary)
	return binary, args, err
}

func (h *Harness) savedProvider(id string) (Provider, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, p := range h.providers {
		if p.ID == id {
			return p, nil
		}
	}
	return Provider{}, errors.New("Choose a saved provider")
}

func (h *Harness) BrowserSignIn(parent context.Context, id, method string, terminal provider.TerminalLogin) (ProviderCheck, error) {
	selected, err := h.savedProvider(id)
	if err != nil {
		return ProviderCheck{}, err
	}
	if selected.Kind == "acp" {
		if method == "" {
			return ProviderCheck{}, errors.New("Choose an authentication method")
		}
		ctx, cancel := context.WithTimeout(parent, 5*time.Minute)
		defer cancel()
		stop := context.AfterFunc(h.ctx, cancel)
		defer stop()
		return checkACP(ctx, selected, method, terminal)
	}
	binary, args, err := loginCommand(selected)
	if err != nil {
		return ProviderCheck{}, err
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Minute)
	defer cancel()
	stop := context.AfterFunc(h.ctx, cancel)
	defer stop()
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Env = cliEnvironment()
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return ProviderCheck{}, errors.New("Sign-in expired or was cancelled. Start again to reconnect")
		}
		return ProviderCheck{}, errors.New("Browser sign-in did not finish. Retry or use the terminal sign-in option")
	}
	return h.CheckProvider(ctx, AgentRequest{Providers: []Provider{selected}})
}

type reasoningOption struct {
	Effort      string `json:"reasoningEffort"`
	Description string `json:"description"`
}

type modelServiceTier struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

type modelOptions struct {
	SupportedReasoningEfforts []reasoningOption  `json:"supportedReasoningEfforts,omitempty"`
	DefaultReasoningEffort    string             `json:"defaultReasoningEffort,omitempty"`
	ServiceTiers              []modelServiceTier `json:"serviceTiers,omitempty"`
	DefaultServiceTier        string             `json:"defaultServiceTier,omitempty"`
}

type ProviderCheck struct {
	ModelOptions          map[string]modelOptions  `json:"modelOptions,omitempty"`
	DefaultModel          string                   `json:"defaultModel,omitempty"`
	ConfiguredServiceTier string                   `json:"configuredServiceTier,omitempty"`
	AuthMethods           []provider.ACPAuthMethod `json:"authMethods,omitempty"`
	TerminalOpened        bool                     `json:"terminalOpened,omitempty"`
	EffortByModel         map[string][]string      `json:"effortByModel,omitempty"`
	OK                    bool                     `json:"ok"`
	SignInRequired        bool                     `json:"signInRequired,omitempty"`
	Detail                string                   `json:"detail"`
	Models                []string                 `json:"models"`
	Executable            string                   `json:"executable,omitempty"`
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

func checkACP(ctx context.Context, p Provider, method string, terminal provider.TerminalLogin) (ProviderCheck, error) {
	path, err := executable(p.Binary)
	if err != nil {
		return ProviderCheck{Detail: err.Error()}, nil
	}
	setup, err := provider.InspectACP(ctx, provider.SessionConfig{Binary: path, Args: p.Args, Env: cliEnvironment()}, method, terminal)
	result := ProviderCheck{Executable: path, AuthMethods: setup.Methods, Models: setup.Models, SignInRequired: setup.NeedsLogin, TerminalOpened: setup.TerminalOpened}
	switch {
	case err != nil:
		result.Detail = err.Error()
	case setup.NeedsLogin:
		result.Detail = "Sign in to this agent and check the connection again."
	default:
		result.OK = !setup.TerminalOpened
		result.Detail = p.Name + " is connected."
	}
	return result, nil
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

	if p.Kind == "acp" {
		ctx, cancel := context.WithTimeout(parent, 20*time.Second)
		defer cancel()
		saved, err := h.savedProvider(p.ID)
		if err != nil || saved.Kind != "acp" {
			return ProviderCheck{}, errors.New("Save this ACP provider before checking it")
		}
		return checkACP(ctx, saved, "", nil)
	}
	if p.Kind == "fake" {
		path, err := executable(p.Binary)
		if err != nil {
			return ProviderCheck{Detail: err.Error(), Models: []string{}}, nil
		}
		return ProviderCheck{OK: true, Detail: fmt.Sprintf("%s is ready.", p.Name), Models: []string{"fake-pro"}, Executable: path}, nil
	}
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
	case "acp":
		ctx, cancel := context.WithTimeout(parent, 20*time.Second)
		defer cancel()
		saved, err := h.savedProvider(p.ID)
		if err != nil || saved.Kind != "acp" {
			return ProviderCheck{}, errors.New("Save this ACP provider before checking it")
		}
		return checkACP(ctx, saved, "", nil)
	case "codex", "fake":
		return discoverCodexModels(parent, p, req.Cwd)
	case "claude":
		found, err := discoverClaudeModels(parent, p)
		if err == nil && found.OK {
			h.claudeEfforts.Store(found.Executable, found.EffortByModel)
		}
		return found, err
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

func discoverCodexModels(parent context.Context, p Provider, cwd string) (ProviderCheck, error) {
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
	found := ProviderCheck{Executable: path, ModelOptions: map[string]modelOptions{}}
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
			modelOptions
			IsDefault  bool   `json:"isDefault"`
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
				found.ModelOptions[model] = entry.modelOptions
				if entry.IsDefault {
					found.DefaultModel = model
				}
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
	if found.DefaultModel != "" {
		params := map[string]string{}
		if cwd != "" {
			params["cwd"] = cwd
		}
		if write(map[string]any{"id": 22, "method": "config/read", "params": params}) == nil {
			raw, err := readResponse(22)
			var settings struct {
				Config struct {
					Model       string `json:"model"`
					ServiceTier string `json:"service_tier"`
				} `json:"config"`
			}
			if err == nil && json.Unmarshal(raw, &settings) == nil {
				if settings.Config.Model != "" {
					found.DefaultModel = settings.Config.Model
				}
				found.ConfiguredServiceTier = settings.Config.ServiceTier
			}
		}
	}
	found.OK, found.Models = true, models
	found.Detail = fmt.Sprintf("Found %d models in Codex CLI.", len(models))
	return found, nil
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
						SupportsEffort *bool    `json:"supportsEffort"`
						Levels         []string `json:"supportedEffortLevels"`
						Value          string   `json:"value"`
						ID             string   `json:"id"`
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
		efforts := map[string][]string{}
		for _, entry := range event.Response.Response.Models {
			model := strings.TrimSpace(entry.Value)
			if model == "" {
				model = strings.TrimSpace(entry.ID)
			}
			if model != "" && !seen[model] {
				models = append(models, model)
				seen[model] = true
				if len(entry.Levels) > 0 && (entry.SupportsEffort == nil || *entry.SupportsEffort) {
					efforts[model] = entry.Levels
				}
			}
		}
		return ProviderCheck{OK: true, Detail: fmt.Sprintf("Found %d models in Claude Code.", len(models)), Models: models, EffortByModel: efforts, Executable: path}, nil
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
