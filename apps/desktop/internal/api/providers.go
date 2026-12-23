package api

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func (h *Harness) loginCommand(provider Provider) (string, []string, error) {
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
		return "", nil, errors.New("Select a coding agent to sign in")
	}
	binary, err := h.agentExecutable(provider)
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

func (h *Harness) profileEnvironment(p Provider, threadID string) ([]string, error) {
	kind := p.Kind
	if isAntigravity(p) {
		kind = "antigravity"
	}
	if h.db == nil || kind != "codex" && kind != "claude" && kind != "antigravity" {
		return nil, nil
	}
	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	if kind == "antigravity" {
		defaultHome, err := h.defaultAntigravityChatHome()
		if err != nil {
			return nil, err
		}
		home := defaultHome
		if threadID != "" {
			home, err = h.db.CurrentChatAccount(threadID, p.ID, kind, home)
			if err != nil {
				return nil, err
			}
			if home == antigravityChatHome && defaultHome == "" {
				home = ""
			}
		}
		overrides, _, err := h.antigravityHomeEnvironment(c, home)
		return overrides, err
	}
	env, _, err := c.Environment(h.store.Dir, kind, nil)
	return env, err
}

func (h *Harness) withProfileEnvironment(p Provider, threadID string) (Provider, error) {
	overrides, err := h.profileEnvironment(p, threadID)
	if err != nil || len(overrides) == 0 {
		return p, err
	}
	env := map[string]string{}
	maps.Copy(env, p.Env)
	for _, v := range overrides {
		key, value, _ := strings.Cut(v, "=")
		env[key] = value
	}
	p.Env = env
	return p, nil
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
		return h.checkACP(ctx, selected, method, terminal, false)
	}
	selected, err = h.withProfileEnvironment(selected, "")
	if err != nil {
		return ProviderCheck{}, err
	}
	binary, args, err := h.loginCommand(selected)
	if err != nil {
		return ProviderCheck{}, err
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Minute)
	defer cancel()
	stop := context.AfterFunc(h.ctx, cancel)
	defer stop()
	cmd := provider.CommandContext(ctx, binary, args...)
	cmd.Env = h.providerCLIEnvironment(selected, binary)
	setProcessGroup(cmd)
	cmd.Cancel = func() error { return killProcessGroup(cmd.Process) }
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
	DisplayName               string             `json:"displayName,omitempty"`
	Description               string             `json:"description,omitempty"`
	ResolvedModel             string             `json:"resolvedModel,omitempty"`
	SupportedReasoningEfforts []reasoningOption  `json:"supportedReasoningEfforts,omitempty"`
	DefaultReasoningEffort    string             `json:"defaultReasoningEffort,omitempty"`
	ServiceTiers              []modelServiceTier `json:"serviceTiers,omitempty"`
	DefaultServiceTier        string             `json:"defaultServiceTier,omitempty"`
}

type ProviderCheck struct {
	PartialModels         bool                      `json:"partialModels,omitempty"`
	CachedModels          bool                      `json:"cachedModels,omitempty"`
	Identity              *provider.AccountIdentity `json:"identity,omitempty"`
	ClaudeAuto            bool                      `json:"claudeAuto,omitempty"`
	ModelOptions          map[string]modelOptions   `json:"modelOptions,omitempty"`
	DefaultModel          string                    `json:"defaultModel,omitempty"`
	ConfiguredServiceTier string                    `json:"configuredServiceTier,omitempty"`
	AuthMethods           []provider.ACPAuthMethod  `json:"authMethods,omitempty"`
	TerminalOpened        bool                      `json:"terminalOpened,omitempty"`
	EffortByModel         map[string][]string       `json:"effortByModel,omitempty"`
	OK                    bool                      `json:"ok"`
	SignInRequired        bool                      `json:"signInRequired,omitempty"`
	Detail                string                    `json:"detail"`
	Models                []string                  `json:"models"`
	Executable            string                    `json:"executable,omitempty"`
}

const providerModelsLimit = 8 * 1024 * 1024

func (h *Harness) checkACP(ctx context.Context, p Provider, method string, terminal provider.TerminalLogin, models bool) (ProviderCheck, error) {
	overrides, err := h.profileEnvironment(p, "")
	if err != nil {
		return ProviderCheck{}, err
	}
	return h.inspectACP(ctx, p, method, terminal, models, overrides)
}

func (h *Harness) inspectACP(ctx context.Context, p Provider, method string, terminal provider.TerminalLogin, models bool, overrides []string) (ProviderCheck, error) {
	path, err := h.agentExecutable(p)
	if err != nil {
		return ProviderCheck{Detail: err.Error()}, nil
	}
	env := append(h.providerCLIEnvironment(p, path), overrides...)
	authMethod := ""
	authMissing := ""
	if isAntigravity(p) {
		env, authMethod, authMissing, err = h.antigravityChatEnvironment(ctx, p, env)
		if err != nil {
			return ProviderCheck{Executable: path, Detail: err.Error()}, nil
		}
		if authMissing != "" {
			return ProviderCheck{Executable: path, SignInRequired: true, Detail: authMissing}, nil
		}
	}
	if len(overrides) > 0 && terminal != nil {
		open := terminal
		terminal = func(ctx context.Context, binary string, args []string) error {
			command, commandArgs := terminalLoginCommand(binary, args, overrides)
			return open(ctx, command, commandArgs)
		}
	}
	args := append(append([]string{}, p.Args...), p.ExtraArgs...)
	if isAntigravity(p) {
		args = antigravityHomeArgs(args, env)
	}
	setup, err := provider.InspectACP(ctx, provider.SessionConfig{Binary: path, Args: args, Env: env, AuthMethod: authMethod, Antigravity: isAntigravity(p)}, method, terminal, models)
	listed := false
	if models && isAntigravity(p) && len(setup.Models) == 0 && ctx.Err() == nil {
		cmd := provider.CommandContext(ctx, path, "models")
		cmd.Env = env
		cmd.WaitDelay = time.Second
		var output boundedProviderOutput
		cmd.Stdout = &output
		if cmd.Run() == nil {
			provider.ReadAntigravityModelListing(&setup, string(output.data))
			listed = len(setup.Models) > 0
		}
	}
	result := ProviderCheck{Executable: path, AuthMethods: setup.Methods, Models: setup.Models, SignInRequired: setup.NeedsLogin, TerminalOpened: setup.TerminalOpened}
	result.PartialModels = listed
	result.DefaultModel = setup.DefaultModel
	result.ModelOptions = map[string]modelOptions{}
	result.EffortByModel = map[string][]string{}
	for id, entry := range setup.ModelOptions {
		result.ModelOptions[id] = modelOptions{DisplayName: entry.Name, DefaultReasoningEffort: entry.DefaultEffort}
		if len(entry.Efforts) > 0 {
			result.EffortByModel[id] = entry.Efforts
		}
	}
	switch {
	case err != nil:
		result.Detail = err.Error()
		if authMethod != "" {
			result.SignInRequired = true
		}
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
	h.mu.Unlock()

	if p.Kind == "acp" {
		ctx, cancel := context.WithTimeout(parent, 20*time.Second)
		defer cancel()
		saved, err := h.savedProvider(p.ID)
		if err != nil || saved.Kind != "acp" {
			return ProviderCheck{}, errors.New("Save this ACP provider before checking it")
		}
		return h.checkACP(ctx, saved, "", nil, false)
	}
	if p.Kind == "fake" {
		path, err := h.agentExecutable(p)
		if err != nil {
			return ProviderCheck{Detail: err.Error(), Models: []string{}}, nil
		}
		return ProviderCheck{OK: true, Detail: fmt.Sprintf("%s is ready.", p.Name), Models: []string{"fake-pro"}, Executable: path}, nil
	}
	if p.Kind == "codex" || p.Kind == "claude" {
		var err error
		p, err = h.withProfileEnvironment(p, "")
		if err != nil {
			return ProviderCheck{}, err
		}
		return h.checkCLISignIn(parent, p, false)
	}
	return ProviderCheck{}, errors.New("Unknown provider kind")
}

func (h *Harness) checkCLISignIn(parent context.Context, p Provider, identity bool) (ProviderCheck, error) {
	path, err := h.agentExecutable(p)
	if err != nil {
		return ProviderCheck{Detail: err.Error(), Models: []string{}}, nil
	}
	args := []string{"login", "status"}
	if p.Kind == "claude" {
		args = []string{"auth", "status", "--json"}
	}
	ctx, cancel := context.WithTimeout(parent, 8*time.Second)
	defer cancel()
	cmd := provider.CommandContext(ctx, path, args...)
	var output, diagnostic boundedProviderOutput
	cmd.Stdout = &output
	cmd.Stderr = &diagnostic
	cmd.WaitDelay = time.Second
	cmd.Env = h.providerCLIEnvironment(p, path)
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
			return ProviderCheck{Detail: fmt.Sprintf("%s sign-in check timed out. Check your installed version and sign-in.", p.Name), Models: []string{}, Executable: path}, nil
		}
		if p.Kind == "claude" && claudeStatusSupported && claudeSignedIn != nil && !*claudeSignedIn {
			return ProviderCheck{SignInRequired: true, Detail: "Claude Code is not signed in. Run claude auth login and check again.", Models: []string{}, Executable: path}, nil
		}
		if p.Kind == "codex" && (strings.EqualFold(strings.TrimSpace(string(output.data)), "Not logged in") || strings.EqualFold(strings.TrimSpace(string(diagnostic.data)), "Not logged in")) {
			return ProviderCheck{SignInRequired: true, Detail: "Codex is not signed in. Run codex login and check again.", Models: []string{}, Executable: path}, nil
		}
		return ProviderCheck{Detail: fmt.Sprintf("%s sign-in check failed. Check your installed version and sign-in.", p.Name), Models: []string{}, Executable: path}, nil
	}
	if p.Kind == "claude" {
		if !claudeStatusSupported || claudeSignedIn == nil {
			return ProviderCheck{Detail: "Claude Code returned an unsupported sign-in status. Update Claude Code and check again.", Models: []string{}, Executable: path}, nil
		}
		if !*claudeSignedIn {
			return ProviderCheck{SignInRequired: true, Detail: "Claude Code is not signed in. Run claude auth login and check again.", Models: []string{}, Executable: path}, nil
		}
	}
	result := ProviderCheck{OK: true, Detail: fmt.Sprintf("%s sign-in check succeeded.", p.Name), Models: []string{}, Executable: path}
	if identity && p.Kind == "claude" {
		var account struct {
			Email          string `json:"email"`
			OrganizationID string `json:"orgId"`
			Organization   string `json:"orgName"`
			Plan           string `json:"subscriptionType"`
			Method         string `json:"authMethod"`
		}
		if json.Unmarshal(output.data, &account) == nil {
			result.Identity = &provider.AccountIdentity{Email: account.Email, OrganizationID: account.OrganizationID, Organization: account.Organization, Plan: account.Plan, Method: account.Method}
		}
	}
	if identity && p.Kind == "codex" {
		result.Identity = provider.ReadCodexAccount(ctx, path, cmd.Env)
	}
	return result, nil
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
	if p.Kind == "acp" {
		saved, err := h.savedProvider(p.ID)
		if err != nil || saved.Kind != "acp" {
			return ProviderCheck{}, errors.New("Save this ACP provider before checking it")
		}
		p = saved
	}
	cacheProvider := p
	p, err := h.withProfileEnvironment(p, req.ThreadID)
	if err != nil {
		return ProviderCheck{}, err
	}
	teamKey := h.teamCatalogKey(p, req.Cwd)
	found, err := h.discoverModels(parent, p, req.Cwd)
	if err == nil && parent.Err() == nil {
		h.saveTeamCatalog(teamKey, p.ID, found)
	}
	if err != nil || parent.Err() != nil || h.db == nil {
		return found, err
	}
	scope := ""
	if p.Kind == "codex" {
		scope = req.Cwd
	}
	cacheKey := []any{cacheProvider.ID, cacheProvider.Kind, cacheProvider.Binary, cacheProvider.Args, cacheProvider.ExtraArgs, cacheProvider.Env, scope}
	if p.Kind == "codex" {
		cacheKey = append(cacheKey, p.Env["CODEX_HOME"])
	}
	if isAntigravity(p) {
		config, configErr := h.readAntigravityChatAuth()
		if configErr == nil && config.Method != "oauth-personal" {
			cacheKey = append(cacheKey, config.Method, config.GCPProject, config.GCPLocation)
		}
		if found.SignInRequired && config.Method == "oauth-business" && p.Env[antigravityOwnedHomeEnvKey] == "1" && h.antigravityGoogleLoginAvailable(parent, cacheProvider) {
			found.OK, found.SignInRequired, found.PartialModels = true, false, true
			found.Detail = "Antigravity is signed in."
		}
	}
	data, _ := json.Marshal(cacheKey)
	key := fmt.Sprintf("model-catalog-v1:%x", sha256.Sum256(data))
	if (p.Kind == "codex" && found.OK) || (p.Kind != "codex" && len(found.Models) > 0) {
		snapshot := ProviderCheck{PartialModels: found.PartialModels || found.SignInRequired, Models: found.Models, ModelOptions: found.ModelOptions, DefaultModel: found.DefaultModel, ConfiguredServiceTier: found.ConfiguredServiceTier, EffortByModel: found.EffortByModel}
		data, _ := json.Marshal(snapshot)
		if !snapshot.PartialModels {
			_ = h.db.SetSetting(key, string(data))
			return found, nil
		}
		_ = h.db.SetSetting(key+":listing", string(data))
	}
	for _, source := range []string{key, key + ":listing"} {
		raw, ok, _ := h.db.GetSetting(source)
		var snapshot ProviderCheck
		if ok && json.Unmarshal([]byte(raw), &snapshot) == nil && len(snapshot.Models) > 0 {
			if p.Kind == "codex" {
				found.CachedModels = true
				snapshot.DefaultModel = ""
			}
			found.PartialModels = snapshot.PartialModels
			found.Models, found.ModelOptions, found.DefaultModel = snapshot.Models, snapshot.ModelOptions, snapshot.DefaultModel
			found.ConfiguredServiceTier, found.EffortByModel = snapshot.ConfiguredServiceTier, snapshot.EffortByModel
			break
		}
	}
	return found, nil
}

func (h *Harness) discoverModels(parent context.Context, p Provider, cwd string) (ProviderCheck, error) {
	switch p.Kind {
	case "acp":
		ctx, cancel := context.WithTimeout(parent, 20*time.Second)
		defer cancel()
		return h.inspectACP(ctx, p, "", nil, true, nil)
	case "codex", "fake":
		return h.discoverCodexModels(parent, p, cwd)
	case "claude":
		found, err := h.discoverClaudeModels(parent, p)
		if err == nil && found.OK {
			h.claudeEfforts.Store(found.Executable, found.EffortByModel)
			ctx, cancel := context.WithTimeout(parent, time.Second)
			defer cancel()
			help, _ := provider.CommandContext(ctx, found.Executable, "--help").Output()
			for _, line := range strings.Split(string(help), "\n") {
				if strings.Contains(line, "--permission-mode") && strings.Contains(line, "\"auto\"") {
					found.ClaudeAuto = true
					break
				}
			}
		}
		return found, err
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
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	lines   *bufio.Scanner
	release func()
}

func startModelCLI(ctx context.Context, path string, env []string, args ...string) (*providerCLIProcess, error) {
	cmd := provider.CommandContext(ctx, path, args...)
	cmd.Env = env
	setProcessGroup(cmd)
	cmd.Cancel = func() error { return killProcessGroup(cmd.Process) }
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
	release, err := provider.StartCancellable(cmd)
	if err != nil {
		stdin.Close()
		stdout.Close()
		return nil, err
	}
	lines := bufio.NewScanner(stdout)
	lines.Buffer(make([]byte, 64*1024), providerModelsLimit)
	return &providerCLIProcess{cmd: cmd, stdin: stdin, lines: lines, release: release}, nil
}

func (p *providerCLIProcess) stop() {
	_ = p.stdin.Close()
	_ = p.cmd.Cancel()
	_ = p.cmd.Wait()
	p.release()
}

func (h *Harness) discoverCodexModels(parent context.Context, p Provider, cwd string) (ProviderCheck, error) {
	path, err := h.agentExecutable(p)
	if err != nil {
		return ProviderCheck{Detail: err.Error(), Models: []string{}}, nil
	}
	ctx, cancel := context.WithTimeout(parent, 12*time.Second)
	defer cancel()
	process, err := startModelCLI(ctx, path, h.providerCLIEnvironment(p, path), "app-server")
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
	if err := write(map[string]any{"id": 1, "method": "initialize", "params": map[string]any{"clientInfo": map[string]string{"name": "soviff", "title": "Soviff", "version": "1"}}}); err != nil {
		return ProviderCheck{Detail: "Unable to initialize Codex model discovery.", Models: []string{}, Executable: path}, nil
	}
	if _, err := readResponse(1); err != nil {
		return providerCLIResult(ctx, parent, p.Name, path, "Codex app-server model discovery failed. Check your installed version and sign-in.")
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
			return providerCLIResult(ctx, parent, p.Name, path, "Codex app-server model discovery failed. Check your installed version and sign-in.")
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
			if entry.Hidden || entry.IsHidden || (strings.EqualFold(entry.Visibility, "hidden") || strings.EqualFold(entry.Visibility, "hide")) {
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
	if len(models) > 0 {
		params := map[string]string{}
		if cwd != "" {
			params["cwd"] = cwd
		}
		if write(map[string]any{"id": 22, "method": "config/read", "params": params}) == nil {
			raw, err := readResponse(22)
			var settings struct {
				Config struct {
					Model           string `json:"model"`
					ServiceTier     string `json:"service_tier"`
					ReasoningEffort string `json:"model_reasoning_effort"`
				} `json:"config"`
			}
			if err == nil && json.Unmarshal(raw, &settings) == nil {
				if seen[settings.Config.Model] {
					found.DefaultModel = settings.Config.Model
				}
				found.ConfiguredServiceTier = settings.Config.ServiceTier
				if options, ok := found.ModelOptions[found.DefaultModel]; ok && (settings.Config.Model == "" || seen[settings.Config.Model]) && slices.ContainsFunc(options.SupportedReasoningEfforts, func(option reasoningOption) bool {
					return option.Effort == settings.Config.ReasoningEffort
				}) {
					options.DefaultReasoningEffort = settings.Config.ReasoningEffort
					found.ModelOptions[found.DefaultModel] = options
				}
			}
		}
	}
	found.OK, found.Models = true, models
	found.Detail = fmt.Sprintf("Found %d models in Codex.", len(models))
	return found, nil
}

type claudeListedModel struct {
	SupportsEffort *bool    `json:"supportsEffort"`
	Levels         []string `json:"supportedEffortLevels"`
	Value          string   `json:"value"`
	ID             string   `json:"id"`
	DisplayName    string   `json:"displayName"`
	Description    string   `json:"description"`
	ResolvedModel  string   `json:"resolvedModel"`
	SupportsFast   bool     `json:"supportsFastMode"`
	Disabled       bool     `json:"disabled"`
}

var versionedClaudeModel = regexp.MustCompile(`^claude-([a-z]+)-([0-9]+(?:-[0-9]+)*?)(?:-[0-9]{8})?(\[1m\])?$`)

func claudeListedModelName(id string) string {
	match := versionedClaudeModel.FindStringSubmatch(id)
	if match == nil {
		return id
	}
	family := strings.ToUpper(match[1][:1]) + match[1][1:]
	label := family + " " + strings.ReplaceAll(match[2], "-", ".")
	if match[3] != "" {
		label += " (1M context)"
	}
	return label
}

func claudeModelCatalog(rows []claudeListedModel, binary string) ProviderCheck {
	result := ProviderCheck{
		Executable: binary, Models: []string{},
		ModelOptions: map[string]modelOptions{}, EffortByModel: map[string][]string{},
	}
	for _, entry := range rows {
		if entry.Value == "default" && !entry.Disabled {
			result.DefaultModel = entry.ResolvedModel
		}
	}
	add := func(id, label string, entry claudeListedModel) {
		if id == "" || id == "default" || entry.Disabled {
			return
		}
		if _, exists := result.ModelOptions[id]; exists {
			return
		}
		options := modelOptions{DisplayName: label, Description: entry.Description, ResolvedModel: entry.ResolvedModel}
		if len(entry.Levels) > 0 && (entry.SupportsEffort == nil || *entry.SupportsEffort) {
			result.EffortByModel[id] = entry.Levels
			options.DefaultReasoningEffort = entry.Levels[0]
			if slices.Contains(entry.Levels, "high") {
				options.DefaultReasoningEffort = "high"
			}
		}
		if entry.SupportsFast {
			options.ServiceTiers = []modelServiceTier{{ID: "fast", Name: "Fast"}}
		}
		result.Models = append(result.Models, id)
		result.ModelOptions[id] = options
	}
	for _, entry := range rows {
		id, label := strings.TrimSpace(entry.Value), entry.DisplayName
		if id == "" {
			id = strings.TrimSpace(entry.ID)
		}
		if resolved := strings.TrimSpace(entry.ResolvedModel); resolved != "" && resolved != id {
			id, label = resolved, claudeListedModelName(resolved)
		}
		if entry.Value != "default" {
			add(id, label, entry)
		}
	}
	for _, entry := range rows {
		if entry.Value == "default" {
			add(result.DefaultModel, claudeListedModelName(result.DefaultModel), entry)
			continue
		}
		label := entry.DisplayName
		if resolved := result.ModelOptions[entry.ResolvedModel]; entry.Value != "" && entry.Value != entry.ResolvedModel && resolved.DisplayName == label {
			label = strings.ToUpper(entry.Value[:1]) + entry.Value[1:]
		}
		add(entry.Value, label, entry)
	}
	result.OK = len(result.Models) > 0
	result.Detail = fmt.Sprintf("Found %d models in Claude Code.", len(result.Models))
	return result
}

func (h *Harness) discoverClaudeModels(parent context.Context, p Provider) (ProviderCheck, error) {
	path, err := h.agentExecutable(p)
	if err != nil {
		return ProviderCheck{Detail: err.Error(), Models: []string{}}, nil
	}
	ctx, cancel := context.WithTimeout(parent, 12*time.Second)
	defer cancel()
	process, err := startModelCLI(ctx, path, h.providerCLIEnvironment(p, path), "--output-format", "stream-json", "--verbose", "--system-prompt", "", "--tools", "", "--input-format", "stream-json", "--print")
	if err != nil {
		return ProviderCheck{Detail: "Unable to start Claude model discovery.", Models: []string{}, Executable: path}, nil
	}
	defer process.stop()
	encoder := json.NewEncoder(process.stdin)
	const requestID = "soviff-model-discovery"
	subtype := "list_models"
	send := func() error {
		return encoder.Encode(map[string]any{
			"type": "control_request", "request_id": requestID,
			"request": map[string]any{"subtype": subtype},
		})
	}
	if err := send(); err != nil {
		return ProviderCheck{Detail: "Claude model discovery failed. Check your installed version and sign-in.", Models: []string{}, Executable: path}, nil
	}
	for process.lines.Scan() {
		var event struct {
			Type     string `json:"type"`
			Response struct {
				Subtype   string `json:"subtype"`
				RequestID string `json:"request_id"`
				Response  struct {
					Models []claudeListedModel `json:"models"`
				} `json:"response"`
			} `json:"response"`
		}
		if json.Unmarshal(process.lines.Bytes(), &event) != nil || event.Type != "control_response" || event.Response.RequestID != requestID {
			continue
		}
		if event.Response.Subtype == "success" {
			if result := claudeModelCatalog(event.Response.Response.Models, path); result.OK {
				return result, nil
			}
		}
		if subtype == "initialize" {
			break
		}
		subtype = "initialize"
		if err := send(); err != nil {
			break
		}
	}
	return providerCLIResult(ctx, parent, p.Name, path, "Claude model discovery failed. Check your installed version and sign-in.")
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
