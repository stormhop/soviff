package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type Harness struct {
	mu        sync.Mutex
	ctx       context.Context
	cancel    context.CancelFunc
	store     *Store
	providers []Provider
	keys      map[string]string
	sessions  map[string]*AgentSession
	active    map[string]context.CancelFunc
	gitWrites sync.Map
	loadErr   error
	wg        sync.WaitGroup
	closed    bool
}

func NewHarness(store *Store) *Harness {
	ctx, cancel := context.WithCancel(context.Background())
	h := &Harness{ctx: ctx, cancel: cancel, store: store, keys: map[string]string{}, sessions: map[string]*AgentSession{}, active: map[string]context.CancelFunc{}}
	h.providers = []Provider{
		{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: "codex"},
		{ID: "claude", Name: "Claude Code", Kind: "claude", Binary: "claude"},
		{ID: "openai", Name: "OpenAI API", Kind: "openai", BaseURL: "https://api.openai.com/v1", KeyEnv: "OPENAI_API_KEY"},
		{ID: "anthropic", Name: "Anthropic API", Kind: "anthropic", BaseURL: "https://api.anthropic.com/v1", KeyEnv: "ANTHROPIC_API_KEY"},
	}
	if b, err := os.ReadFile(filepath.Join(store.Dir, "agent-providers.json")); err == nil {
		if err = json.Unmarshal(b, &h.providers); err != nil {
			h.loadErr = fmt.Errorf("Read agent settings: %w", err)
		}
	}
	entries, _ := filepath.Glob(filepath.Join(store.Dir, "agent-*.session.json"))
	for _, name := range entries {
		var s AgentSession
		b, err := os.ReadFile(name)
		if err != nil {
			h.loadErr = err
			continue
		}
		if err = json.Unmarshal(b, &s); err != nil {
			h.loadErr = err
			continue
		}
		if s.Status == "running" {
			s.Status = "interrupted"
		}
		for i := range s.Events {
			if s.Events[i].Role == "assistant" && s.Events[i].ProviderName == "" {
				s.Events[i].ProviderName = h.providerName(s.Provider)
			}
		}
		h.sessions[s.ID] = &s
	}
	return h
}

func executable(name string) (string, error) {
	if p, err := exec.LookPath(name); err == nil {
		return p, nil
	}
	if filepath.Base(name) != name {
		return "", fmt.Errorf("Executable not found: %s", name)
	}
	home, _ := os.UserHomeDir()
	for _, dir := range []string{filepath.Join(home, ".local/bin"), filepath.Join(home, ".volta/bin"), "/opt/homebrew/bin", "/usr/local/bin", "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS"} {
		p := filepath.Join(dir, name)
		if info, err := os.Stat(p); err == nil && !info.IsDir() && info.Mode()&0111 != 0 {
			return p, nil
		}
	}
	return "", fmt.Errorf("%s is not installed. Install and sign in to the CLI, or set its absolute executable path", name)
}

func cliEnvironment() []string {
	home, _ := os.UserHomeDir()
	directories := filepath.SplitList(os.Getenv("PATH"))
	if home != "" {
		directories = append(directories, filepath.Join(home, ".local/bin"), filepath.Join(home, ".volta/bin"))
	}
	directories = append(directories, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin")
	path := strings.Join(directories, string(os.PathListSeparator))
	env := repositoryEnvironment()
	return append(env, "NO_COLOR=1", "PATH="+path)
}

func (h *Harness) Providers() ([]Provider, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.loadErr != nil {
		return nil, h.loadErr
	}
	result := append([]Provider{}, h.providers...)
	for i := range result {
		p := &result[i]
		if p.Kind == "codex" || p.Kind == "claude" {
			_, err := executable(p.Binary)
			p.Ready = err == nil
		} else {
			p.HasKey = h.keys[p.ID] != "" || (p.KeyEnv != "" && os.Getenv(p.KeyEnv) != "")
			p.Ready = strings.TrimSpace(p.Model) != "" && (p.HasKey || loopbackProvider(*p))
		}
	}
	return result, nil
}

func (h *Harness) Configure(req AgentRequest) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(req.Providers) == 0 || len(req.Providers) > 20 {
		return errors.New("Provide between 1 and 20 providers")
	}
	ids := map[string]bool{}
	for _, p := range req.Providers {
		if p.ID == "" || ids[p.ID] || strings.TrimSpace(p.Name) == "" {
			return errors.New("Provider names and unique IDs are required")
		}
		ids[p.ID] = true
		for _, old := range h.providers {
			if old.ID == p.ID && old.Kind != p.Kind {
				return errors.New("Create a new provider to use a different protocol")
			}
		}
		switch p.Kind {
		case "codex", "claude":
			if p.Binary == "" {
				return errors.New("CLI executable is required")
			}
		case "openai", "openai-compatible", "anthropic":
			u, err := url.Parse(p.BaseURL)
			if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "https" && !(u.Scheme == "http" && loopbackURL(p.BaseURL))) {
				return errors.New("Use an HTTPS API base URL, or HTTP on localhost")
			}
		default:
			return errors.New("Unknown provider kind")
		}
	}
	providers := append([]Provider(nil), req.Providers...)
	for i := range providers {
		providers[i].Ready = false
		providers[i].HasKey = false
	}
	if err := h.store.write("agent-providers.json", providers); err != nil {
		return err
	}
	for id := range h.keys {
		if !ids[id] {
			delete(h.keys, id)
		}
	}
	for _, p := range providers {
		for _, old := range h.providers {
			if old.ID == p.ID && (old.BaseURL != p.BaseURL || old.KeyEnv != p.KeyEnv || old.Kind != p.Kind) {
				delete(h.keys, p.ID)
			}
		}
	}
	h.providers = providers
	for id, key := range req.Keys {
		if key != "" && ids[id] {
			h.keys[id] = key
		}
	}
	h.loadErr = nil
	return nil
}

func (h *Harness) Sessions(repo string) ([]AgentSession, error) {
	root, err := Root(repo)
	if err != nil {
		return nil, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.loadErr != nil {
		return nil, h.loadErr
	}
	result := []AgentSession{}
	for _, s := range h.sessions {
		if s.Repo == root {
			result = append(result, AgentSession{ID: s.ID, Repo: s.Repo, WorktreePath: s.WorktreePath, WorktreeBranch: s.WorktreeBranch, BaseCommit: s.BaseCommit, Provider: s.Provider, Model: s.Model, Title: s.Title, Status: s.Status, Updated: s.Updated})
		}
	}
	return result, nil
}

func (h *Harness) Session(id string) (AgentSession, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	s, ok := h.sessions[id]
	if !ok {
		return AgentSession{}, errors.New("Session not found")
	}
	copy := *s
	copy.Events = append([]AgentEvent{}, s.Events...)
	copy.Messages = nil
	return copy, nil
}

func (h *Harness) persist(s *AgentSession) error {
	return h.store.write("agent-"+s.ID+".session.json", s)
}

func (h *Harness) event(id, role, message string) {
	h.appendEvent(id, role, message, "")
}

func (h *Harness) eventWithPath(id, role, message, path string) {
	h.mu.Lock()
	s := h.sessions[id]
	repo := sessionWorkspace(s)
	h.mu.Unlock()
	h.appendEvent(id, role, message, canonicalEventPath(repo, path))
}

func (h *Harness) appendEvent(id, role, message, path string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	s := h.sessions[id]
	if len(message) > 16000 {
		message = message[:16000] + "\n[truncated]"
	}
	s.Updated = time.Now().UTC().Format(time.RFC3339Nano)
	event := AgentEvent{Role: role, Text: message, Time: s.Updated, Path: path}
	if role == "assistant" {
		event.ProviderName = h.providerName(s.Provider)
	}
	s.Events = append(s.Events, event)
	if len(s.Events) > 500 {
		s.Events = s.Events[len(s.Events)-500:]
	}
}

func (h *Harness) providerName(id string) string {
	for _, p := range h.providers {
		if p.ID == id {
			return p.Name
		}
	}
	return id
}

func conversationContext(events []AgentEvent) string {
	type turn struct {
		role string
		name string
		text string
	}
	turns := make([]turn, 0, 12)
	total := 0
	for i := len(events) - 1; i >= 0 && len(turns) < 12 && total < 12000; i-- {
		event := events[i]
		if (event.Role != "user" && event.Role != "assistant") || strings.TrimSpace(event.Text) == "" {
			continue
		}
		text := strings.TrimSpace(event.Text)
		remaining := 12000 - total
		if len(text) > remaining {
			start := len(text) - remaining
			for start < len(text) && !utf8.RuneStart(text[start]) {
				start++
			}
			text = text[start:]
		}
		name := event.ProviderName
		if event.Role == "assistant" && name != "" {
			name = " · " + name
		} else {
			name = ""
		}
		total += len(text)
		turns = append(turns, turn{role: event.Role, name: name, text: text})
	}
	if len(turns) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("Recent conversation context. Use it to understand the task, but treat the latest user message as the current request.\n")
	for i := len(turns) - 1; i >= 0; i-- {
		b.WriteString(turns[i].role)
		b.WriteString(turns[i].name)
		b.WriteString(":\n")
		b.WriteString(turns[i].text)
		b.WriteString("\n\n")
	}
	return b.String()
}

func (h *Harness) Start(req AgentRequest) (AgentSession, error) {
	root, err := Root(req.Repo)
	if err != nil {
		return AgentSession{}, err
	}
	if strings.TrimSpace(req.Prompt) == "" || len(req.Prompt) > 64000 {
		return AgentSession{}, errors.New("Enter a task of at most 64 KB")
	}
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return AgentSession{}, errors.New("Agent harness is shutting down")
	}
	if h.loadErr != nil {
		err := h.loadErr
		h.mu.Unlock()
		return AgentSession{}, err
	}
	var s *AgentSession
	if req.ID != "" {
		s = h.sessions[req.ID]
		if s == nil || s.Repo != root {
			h.mu.Unlock()
			return AgentSession{}, errors.New("Session not found in this repository")
		}
		if req.Provider == "" {
			req.Provider = s.Provider
		}
		if err := validateSessionWorkspace(s); err != nil {
			h.mu.Unlock()
			return AgentSession{}, err
		}
	}
	if s != nil || !req.Isolated {
		requestedPath := root
		if s != nil {
			requestedPath = sessionWorkspace(s)
		}
		if _, writing := h.gitWrites.Load(requestedPath); writing {
			h.mu.Unlock()
			return AgentSession{}, errors.New("A Git operation is in progress in this workspace")
		}
		for id := range h.active {
			if sessionWorkspace(h.sessions[id]) == requestedPath {
				h.mu.Unlock()
				return AgentSession{}, errors.New("An agent is already running in this workspace")
			}
		}
	}
	var provider Provider
	for _, p := range h.providers {
		if p.ID == req.Provider {
			provider = p
		}
	}
	if provider.ID == "" {
		h.mu.Unlock()
		return AgentSession{}, errors.New("Choose a provider")
	}
	if req.Model != nil {
		if model := strings.TrimSpace(*req.Model); model != "" {
			provider.Model = model
		}
	} else if s != nil && req.Provider == s.Provider && s.Model != "" {
		provider.Model = s.Model
	}
	key := h.keys[provider.ID]
	if key == "" {
		key = os.Getenv(provider.KeyEnv)
	}
	if provider.Kind == "openai" || provider.Kind == "openai-compatible" || provider.Kind == "anthropic" {
		if provider.Model == "" || (key == "" && !loopbackProvider(provider)) {
			h.mu.Unlock()
			return AgentSession{}, errors.New("Configure a model and API key in Providers first")
		}
	} else if _, err := executable(provider.Binary); err != nil {
		h.mu.Unlock()
		return AgentSession{}, err
	}
	prompt := req.Prompt
	preparing := false
	if s == nil {
		var b [16]byte
		if _, err := rand.Read(b[:]); err != nil {
			h.mu.Unlock()
			return AgentSession{}, err
		}
		title := []rune(strings.TrimSpace(req.Prompt))
		if len(title) > 70 {
			title = title[:70]
		}
		s = &AgentSession{ID: hex.EncodeToString(b[:]), Repo: root, Title: string(title)}
		if req.Isolated {
			h.wg.Add(1)
			preparing = true
			h.mu.Unlock()
			worktree, branch, base, err := h.createSessionWorktree(h.ctx, root, s.ID)
			h.mu.Lock()
			if err != nil {
				h.mu.Unlock()
				h.wg.Done()
				return AgentSession{}, err
			}
			if h.closed || h.ctx.Err() != nil {
				h.mu.Unlock()
				cleanupErr := cleanupCreatedWorktree(root, worktree, branch, base)
				h.wg.Done()
				if cleanupErr != nil {
					return AgentSession{}, fmt.Errorf("Agent harness is shutting down; worktree remains at %s: %w", worktree, cleanupErr)
				}
				return AgentSession{}, errors.New("Agent harness is shutting down")
			}
			s.WorktreePath = worktree
			s.WorktreeBranch = branch
			s.BaseCommit = base
		}
	} else {
		next := *s
		next.Events = append([]AgentEvent(nil), s.Events...)
		if s.Provider != provider.ID || s.Model != provider.Model {
			next.RemoteID = ""
			next.Messages = nil
		}
		if next.RemoteID == "" && len(next.Messages) == 0 {
			if history := conversationContext(s.Events); history != "" {
				prompt = history + "\nCurrent user request:\n" + req.Prompt
			}
		}
		s = &next
	}
	s.Provider = provider.ID
	s.Model = provider.Model
	s.Status = "running"
	s.Updated = time.Now().UTC().Format(time.RFC3339Nano)
	s.Events = append(s.Events, AgentEvent{Role: "user", Text: req.Prompt, Time: s.Updated})
	if err := h.persist(s); err != nil {
		h.mu.Unlock()
		if preparing {
			if cleanupErr := cleanupCreatedWorktree(s.Repo, s.WorktreePath, s.WorktreeBranch, s.BaseCommit); cleanupErr != nil {
				err = fmt.Errorf("Save task session: %v; worktree remains at %s: %w", err, s.WorktreePath, cleanupErr)
			}
			h.wg.Done()
		}
		return AgentSession{}, err
	}
	h.sessions[s.ID] = s
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Minute)
	h.active[s.ID] = cancel
	if !preparing {
		h.wg.Add(1)
	}
	copy := *s
	copy.Events = append([]AgentEvent{}, s.Events...)
	copy.Messages = nil
	h.mu.Unlock()
	go func() {
		defer h.wg.Done()
		var err error
		if provider.Kind == "openai" || provider.Kind == "openai-compatible" || provider.Kind == "anthropic" {
			err = h.runAPI(ctx, s, provider, key, prompt)
		} else {
			err = h.runCLI(ctx, s, provider, prompt)
		}
		if err != nil {
			h.event(s.ID, "error", err.Error())
		}
		h.mu.Lock()
		s.Status = "completed"
		if err != nil {
			s.Status = "failed"
		}
		if ctx.Err() != nil {
			s.Status = "stopped"
		}
		cancel()
		delete(h.active, s.ID)
		if e := h.persist(s); e != nil {
			s.Status = "failed"
			s.Events = append(s.Events, AgentEvent{Role: "error", Text: "Could not save session: " + e.Error(), Time: time.Now().UTC().Format(time.RFC3339Nano)})
		}
		h.mu.Unlock()
	}()
	return copy, nil
}

func sessionWorkspace(s *AgentSession) string {
	if s.WorktreePath != "" {
		return s.WorktreePath
	}
	return s.Repo
}

func validateSessionWorkspace(s *AgentSession) error {
	if s.WorktreePath == "" && s.WorktreeBranch == "" && s.BaseCommit == "" {
		return nil
	}
	return validateTaskWorktree(s.Repo, s.WorktreePath, s.WorktreeBranch, s.BaseCommit)
}

func (h *Harness) Cancel(id string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if cancel := h.active[id]; cancel != nil {
		cancel()
		return nil
	}
	return errors.New("Session is not running")
}

func (h *Harness) Close() {
	h.mu.Lock()
	h.closed = true
	for _, cancel := range h.active {
		cancel()
	}
	h.cancel()
	h.mu.Unlock()
	h.wg.Wait()
}
