package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/mod/semver"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/orchestrator"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
	dbstore "github.com/stormhop/hunklo/apps/desktop/internal/store"
)

type Harness struct {
	claudeEfforts        sync.Map
	mu                   sync.Mutex
	approvalMu           sync.Mutex
	ctx                  context.Context
	cancel               context.CancelFunc
	store                *Store
	db                   *dbstore.Store
	sink                 *orchestrator.Sink
	pool                 *provider.Pool
	adapters             map[string]provider.Adapter
	providers            []Provider
	keys                 map[string]string
	active               map[string]context.CancelFunc
	activeWorkspaces     map[string]string
	retryDelay           time.Duration
	OnNotify             func(threadID, kind string)
	gitWrites            sync.Map
	loadErr              error
	wg                   sync.WaitGroup
	closed               bool
	restoreTurnFiles     func(string, string, []string) error
	commitTurnCompleteFn func(string, string, orchestrator.Decision) (*model.QueuedMessage, error)
}

func NewHarness(stateStore *Store) *Harness {
	ctx, cancel := context.WithCancel(context.Background())
	h := &Harness{
		restoreTurnFiles: restoreCheckpointPaths,
		ctx:              ctx,
		cancel:           cancel,
		store:            stateStore,
		pool:             provider.NewPool(provider.DefaultIdleTimeout),
		adapters: map[string]provider.Adapter{
			"codex":             provider.NewCodexAdapter(),
			"claude":            provider.NewClaudeAdapter(),
			"openai":            provider.NewAPIAdapter("openai"),
			"openai-compatible": provider.NewAPIAdapter("openai-compatible"),
			"anthropic":         provider.NewAPIAdapter("anthropic"),
			"fake":              provider.NewFakeAdapter(),
			"acp":               provider.ACPAdapter{},
		},
		keys:             map[string]string{},
		active:           map[string]context.CancelFunc{},
		activeWorkspaces: map[string]string{},
		retryDelay:       400 * time.Millisecond,
	}
	h.providers = []Provider{
		{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: "codex"},
		{ID: "claude", Name: "Claude Code", Kind: "claude", Binary: "claude"},
		{ID: "openai", Name: "OpenAI API", Kind: "openai", BaseURL: "https://api.openai.com/v1", KeyEnv: "OPENAI_API_KEY"},
		{ID: "anthropic", Name: "Anthropic API", Kind: "anthropic", BaseURL: "https://api.anthropic.com/v1", KeyEnv: "ANTHROPIC_API_KEY"},
	}
	if stateStore != nil {
		if b, err := os.ReadFile(filepath.Join(stateStore.Dir, "agent-providers.json")); err == nil {
			if err = json.Unmarshal(b, &h.providers); err != nil {
				h.loadErr = fmt.Errorf("Read agent settings: %w", err)
			}
		}
		db, err := dbstore.Open(filepath.Join(stateStore.Dir, "hunklo.db"))
		if err != nil {
			h.loadErr = fmt.Errorf("Open database: %w", err)
		} else {
			h.db = db
			h.sink = orchestrator.NewSink(db)
			_, _ = db.RecoverRunningThreads()
			h.wg.Add(1)
			go h.checkpointGC()
		}
	}
	return h
}

func (h *Harness) DB() *dbstore.Store {
	return h.db
}

func (h *Harness) appSettingsLocked() AppSettings {
	cfg := model.DefaultAppSettings()
	if h.db != nil {
		if raw, ok, err := h.db.GetSetting(appSettingsKey); err == nil && ok && raw != "" {
			_ = json.Unmarshal([]byte(raw), &cfg)
		}
	}
	return sanitizeAppSettings(cfg)
}

func newID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

func extraCLIDirs(home string) []string {
	var dirs []string
	if home != "" {
		dirs = append(
			dirs,
			filepath.Join(home, ".local/bin"),
			filepath.Join(home, ".opencode/bin"),
			filepath.Join(home, ".claude/local"),
			filepath.Join(home, ".volta/bin"),
			filepath.Join(home, ".bun/bin"),
			filepath.Join(home, ".npm-global/bin"),
			filepath.Join(home, "Library/pnpm"),
			filepath.Join(home, ".local/share/pnpm"),
			filepath.Join(home, ".local/share/mise/shims"),
			filepath.Join(home, ".asdf/shims"),
		)
		if nvmBins, _ := filepath.Glob(filepath.Join(home, ".nvm/versions/node/*/bin")); len(nvmBins) > 0 {
			for i := len(nvmBins) - 1; i >= 0; i-- {
				dirs = append(dirs, nvmBins[i])
			}
		}
		if fnmBins, _ := filepath.Glob(filepath.Join(home, ".fnm/node-versions/*/installation/bin")); len(fnmBins) > 0 {
			for i := len(fnmBins) - 1; i >= 0; i-- {
				dirs = append(dirs, fnmBins[i])
			}
		}
		if fnmMacBins, _ := filepath.Glob(filepath.Join(home, "Library/Application Support/fnm/node-versions/*/installation/bin")); len(fnmMacBins) > 0 {
			for i := len(fnmMacBins) - 1; i >= 0; i-- {
				dirs = append(dirs, fnmMacBins[i])
			}
		}
	}
	dirs = append(
		dirs,
		"/opt/homebrew/bin",
		"/usr/local/bin",
		"/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS",
	)
	return dirs
}

func executable(name string) (string, error) {
	if p, err := exec.LookPath(name); err == nil {
		return p, nil
	}
	if filepath.Base(name) != name {
		return "", fmt.Errorf("Executable not found: %s", name)
	}
	home, _ := os.UserHomeDir()
	for _, dir := range extraCLIDirs(home) {
		p := filepath.Join(dir, name)
		if info, err := os.Stat(p); err == nil && !info.IsDir() && info.Mode()&0111 != 0 {
			return p, nil
		}
	}
	if name == "claude" && home != "" {
		root := filepath.Join(home, "Library", "Application Support", "Claude", "claude-code")
		versions, _ := os.ReadDir(root)
		slices.SortFunc(versions, func(a, b os.DirEntry) int {
			return semver.Compare("v"+b.Name(), "v"+a.Name())
		})
		for _, version := range versions {
			if !version.IsDir() || !semver.IsValid("v"+version.Name()) {
				continue
			}
			bundles, _ := filepath.Glob(filepath.Join(root, version.Name(), "*", "claude.app", "Contents", "MacOS", "claude"))
			for _, candidate := range bundles {
				if path, err := exec.LookPath(candidate); err == nil {
					return path, nil
				}
			}
		}
	}
	return "", fmt.Errorf("%s is not installed. Install and sign in to the CLI, or set its absolute executable path", name)
}

func cliEnvironment() []string {
	home, _ := os.UserHomeDir()
	directories := filepath.SplitList(os.Getenv("PATH"))
	directories = append(directories, extraCLIDirs(home)...)
	directories = append(directories, "/usr/bin", "/bin")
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
		if p.Kind == "codex" || p.Kind == "claude" || p.Kind == "fake" || p.Kind == "acp" {
			_, err := executable(p.Binary)
			p.Ready = err == nil
		} else {
			p.HasKey = h.keys[p.ID] != "" || (p.KeyEnv != "" && os.Getenv(p.KeyEnv) != "")
			p.Ready = strings.TrimSpace(p.Model) != "" && (p.HasKey || loopbackProvider(*p))
		}
		if adapter := h.adapters[p.Kind]; adapter != nil {
			p.Capabilities = adapter.Capabilities(p.Model)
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
		case "codex", "claude", "fake", "acp":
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
		providers[i].Capabilities = ProviderCapabilities{}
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
	if h.db != nil {
		h.loadErr = nil
	}
	return nil
}

func (h *Harness) ListThreads(req ThreadsListRequest) (ThreadListResponse, error) {
	if h.loadErr != nil {
		return ThreadListResponse{}, h.loadErr
	}
	if h.db == nil {
		return ThreadListResponse{}, errors.New("Thread store is unavailable")
	}
	repo := ""
	if strings.TrimSpace(req.Repo) != "" {
		root, err := Root(req.Repo)
		if err != nil {
			return ThreadListResponse{}, err
		}
		repo = root
	}
	return h.db.ListThreads(repo, req.IncludeArchived)
}

func (h *Harness) GetThread(id string) (ThreadSnapshot, error) {
	if h.loadErr != nil {
		return ThreadSnapshot{}, h.loadErr
	}
	if h.db == nil {
		return ThreadSnapshot{}, errors.New("Thread store is unavailable")
	}
	snap, err := h.db.GetThread(id)
	if errors.Is(err, dbstore.ErrNotFound) {
		return ThreadSnapshot{}, errors.New("Thread not found")
	}
	return snap, err
}

func (h *Harness) CreateThread(req ThreadCreateRequest) (Thread, error) {
	if h.loadErr != nil {
		return Thread{}, h.loadErr
	}
	if h.db == nil {
		return Thread{}, errors.New("Thread store is unavailable")
	}
	root, err := Root(req.Repo)
	if err != nil {
		return Thread{}, err
	}
	id, err := newID()
	if err != nil {
		return Thread{}, err
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "New thread"
	}
	t := Thread{
		ID:       id,
		Repo:     root,
		Title:    title,
		Provider: req.Provider,
		Model:    req.Model,
		Status:   model.ThreadIdle,
		Settings: req.Settings,
	}
	if req.Isolated {
		worktree, branch, base, err := h.createSessionWorktree(h.ctx, root, id)
		if err != nil {
			return Thread{}, err
		}
		t.Worktree = worktree
		t.Branch = branch
		t.BaseCommit = base
	}
	created, _, err := h.db.CreateThread(t)
	if err != nil && t.Worktree != "" {
		_ = cleanupCreatedWorktree(root, t.Worktree, t.Branch, t.BaseCommit)
	}
	return created, err
}

func (h *Harness) RenameThread(id, title string) (Thread, error) {
	trimmed := strings.TrimSpace(title)
	if trimmed == "" || len(trimmed) > 200 {
		return Thread{}, errors.New("Enter a thread title between 1 and 200 characters")
	}
	if h.db == nil {
		return Thread{}, errors.New("Thread store is unavailable")
	}
	updated, _, err := h.db.UpdateThread(id, func(t *model.Thread) error {
		t.Title = trimmed
		return nil
	})
	if errors.Is(err, dbstore.ErrNotFound) {
		return Thread{}, errors.New("Thread not found")
	}
	return updated, err
}

func (h *Harness) ArchiveThread(id string) (Thread, error) {
	h.mu.Lock()
	_, running := h.active[id]
	if running {
		h.mu.Unlock()
		return Thread{}, errors.New("Stop the active run before archiving this thread")
	}
	if h.db == nil {
		h.mu.Unlock()
		return Thread{}, errors.New("Thread store is unavailable")
	}
	updated, _, err := h.db.UpdateThread(id, func(t *model.Thread) error {
		t.Archived = true
		return nil
	})
	var session provider.Session
	if err == nil {
		session = h.pool.Detach(id)
	}
	h.mu.Unlock()
	if session != nil {
		_ = session.Close()
	}
	if errors.Is(err, dbstore.ErrNotFound) {
		return Thread{}, errors.New("Thread not found")
	}
	return updated, err
}

func (h *Harness) RestoreThread(id string) (Thread, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.db == nil {
		return Thread{}, errors.New("Thread store is unavailable")
	}
	updated, _, err := h.db.UpdateThread(id, func(t *model.Thread) error {
		t.Archived = false
		return nil
	})
	if errors.Is(err, dbstore.ErrNotFound) {
		return Thread{}, errors.New("Thread not found")
	}
	return updated, err
}

func (h *Harness) DeleteThread(id string) error {
	return h.DeleteThreadConfirmed(id, false)
}

func (h *Harness) DeleteThreadConfirmed(id string, confirmWorktree bool) error {
	h.mu.Lock()
	_, running := h.active[id]
	if running {
		h.mu.Unlock()
		return errors.New("Stop the active run before deleting this thread")
	}
	if h.db == nil {
		h.mu.Unlock()
		return errors.New("Thread store is unavailable")
	}
	snap, err := h.db.GetThread(id)
	if err != nil {
		h.mu.Unlock()
		if errors.Is(err, dbstore.ErrNotFound) {
			return errors.New("Thread not found")
		}
		return err
	}
	if snap.Thread.Worktree != "" {
		if !confirmWorktree {
			h.mu.Unlock()
			return errors.New("Confirm removal of this thread's isolated worktree")
		}
		if err := validateThreadWorkspace(snap.Thread); err != nil {
			h.mu.Unlock()
			return err
		}
	}
	for threadID, workspace := range h.activeWorkspaces {
		if workspace == snap.Thread.Repo || workspace == threadWorkspace(snap.Thread) {
			h.mu.Unlock()
			return fmt.Errorf("Wait for thread %s to finish before deleting this thread", threadID)
		}
	}
	locked := make([]string, 0, 2)
	seenWorkspaces := map[string]bool{}
	for _, workspace := range []string{snap.Thread.Repo, threadWorkspace(snap.Thread)} {
		if seenWorkspaces[workspace] {
			continue
		}
		seenWorkspaces[workspace] = true
		if _, ok := h.gitWrites.Load(workspace); ok {
			for _, key := range locked {
				h.gitWrites.Delete(key)
			}
			h.mu.Unlock()
			return errors.New("Wait for Git to finish before deleting this thread")
		}
		if _, busy := h.gitWrites.LoadOrStore(workspace, true); busy {
			for _, key := range locked {
				h.gitWrites.Delete(key)
			}
			h.mu.Unlock()
			return errors.New("A Git operation is already in progress in this checkout")
		}
		locked = append(locked, workspace)
	}
	h.mu.Unlock()
	defer func() {
		for _, workspace := range locked {
			h.gitWrites.Delete(workspace)
		}
	}()
	h.pool.Evict(id)
	if snap.Thread.Worktree != "" {
		if _, err := git(snap.Thread.Repo, "worktree", "remove", "--force", snap.Thread.Worktree); err != nil {
			return fmt.Errorf("Remove isolated worktree: %w", err)
		}
		_, _ = git(snap.Thread.Repo, "update-ref", "-d", "refs/heads/"+snap.Thread.Branch, snap.Thread.BaseCommit)
	}
	_, err = h.db.DeleteThread(id)
	if errors.Is(err, dbstore.ErrNotFound) {
		return errors.New("Thread not found")
	}
	if err != nil {
		return err
	}
	if err := GCCheckpointRefs(snap.Thread.Repo, id, time.Time{}); err != nil {
		return fmt.Errorf("Thread deleted, but checkpoint references could not be collected: %w", err)
	}
	return nil
}

func (h *Harness) RespondApproval(id, decision string) (Approval, error) {
	h.approvalMu.Lock()
	defer h.approvalMu.Unlock()
	if h.db == nil {
		return Approval{}, errors.New("Thread store is unavailable")
	}
	if decision != "allow" && decision != "deny" && decision != "always" {
		return Approval{}, errors.New("Invalid approval decision")
	}
	if decision == "always" {
		if err := h.persistApprovalRule(id); err != nil {
			return Approval{}, err
		}
	}
	resolved, _, err := h.db.ResolveApproval(id, decision)
	if errors.Is(err, dbstore.ErrNotFound) {
		return Approval{}, errors.New("Approval request not found")
	}
	if err != nil {
		return Approval{}, err
	}
	if sess := h.pool.Get(resolved.ThreadID); sess != nil {
		_ = sess.RespondApproval(id, provider.Decision{Action: decision})
	}
	return resolved, nil
}

func (h *Harness) persistApprovalRule(id string) error {
	threads, err := h.db.ListThreads("", true)
	if err != nil {
		return err
	}
	var thread model.Thread
	var approval model.Approval
	for _, candidate := range threads.Threads {
		snap, getErr := h.db.GetThread(candidate.ID)
		if getErr != nil {
			continue
		}
		for _, current := range snap.Approvals {
			if current.ID == id {
				thread = snap.Thread
				approval = current
				break
			}
		}
		if approval.ID != "" {
			break
		}
	}
	if approval.ID == "" {
		return errors.New("Approval request not found")
	}
	if approval.Status != "pending" {
		return errors.New("Approval request is no longer pending")
	}
	tool := approval.Tool
	if tool == "" {
		tool = approval.Kind
	}
	pattern := approval.Command
	if len(approval.Paths) > 0 {
		pattern = approval.Paths[0]
		if filepath.IsAbs(pattern) {
			relative, err := filepath.Rel(thread.Repo, pattern)
			if err != nil || relative == "." || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
				return errors.New("Always allow requires a path inside the project")
			}
			pattern = filepath.ToSlash(relative)
		} else {
			clean := filepath.Clean(pattern)
			if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
				return errors.New("Always allow requires a path inside the project")
			}
			pattern = filepath.ToSlash(clean)
		}
	}
	if tool == "" || strings.TrimSpace(pattern) == "" || strings.ContainsAny(tool+pattern, "\r\n") {
		return errors.New("Always allow requires a specific tool command or path")
	}
	h.mu.Lock()
	settings := h.appSettingsLocked()
	for _, rule := range settings.Permissions.Rules {
		if rule.Tool == tool && rule.Pattern == pattern && rule.Project == thread.Repo && rule.Provider == thread.Provider && rule.Action == "allow" && rule.Source == "always" {
			h.mu.Unlock()
			return h.db.SetApprovalRule(id, rule)
		}
	}
	rule := model.PermissionRule{
		Pattern:  pattern,
		Tool:     tool,
		Action:   "allow",
		Scope:    "project",
		Project:  thread.Repo,
		Provider: thread.Provider,
		Source:   "always",
	}
	settings.Permissions.Rules = append([]model.PermissionRule{rule}, settings.Permissions.Rules...)
	raw, err := json.Marshal(sanitizeAppSettings(settings))
	if err == nil {
		err = validateAppSettings(settings)
	}
	if err == nil {
		err = h.db.SetSetting(appSettingsKey, string(raw))
	}
	h.mu.Unlock()
	if err != nil {
		return err
	}
	return h.db.SetApprovalRule(id, rule)
}

func (h *Harness) autoResolveApproval(a model.Approval) {
	if h.db == nil {
		return
	}
	snap, err := h.db.GetThread(a.ThreadID)
	if err != nil {
		return
	}
	target := a.Command
	if len(a.Paths) > 0 {
		target = a.Paths[0]
	}
	action := a.AutoDecision
	if action == "" {
		action = h.permissionDecision(snap.Thread, a.Tool, target)
	}
	if action == "allow" || action == "deny" {
		_, _ = h.RespondApproval(a.ID, action)
	}
}

func (h *Harness) CompactThread(id string) error {
	sess := h.pool.Get(id)
	if sess != nil {
		return sess.Compact()
	}
	return h.compactClaudeThread(id)
}

func (h *Harness) compactClaudeThread(id string) error {
	snap, err := h.GetThread(id)
	if err != nil {
		return err
	}
	h.mu.Lock()
	entry, ok := h.findProviderLocked(snap.Thread.Provider)
	h.mu.Unlock()
	if !ok || entry.Kind != "claude" || snap.Thread.RemoteID == "" {
		return errors.New("No active provider session to compact")
	}
	_, err = h.SendThread(ThreadSendRequest{ID: id, Repo: snap.Thread.Repo, Provider: entry.ID, Settings: snap.Thread.Settings, Prompt: "/compact"})
	return err
}

func (h *Harness) RemoveQueueItem(id string) error {
	if h.db == nil {
		return errors.New("Thread store is unavailable")
	}
	_, _, err := h.db.RemoveQueuedMessage(id)
	if errors.Is(err, dbstore.ErrNotFound) {
		return errors.New("Queued message not found")
	}
	return err
}

func (h *Harness) UndoTurn(threadID, turnID, latestTurnID string) (int, error) {
	h.mu.Lock()
	if h.db == nil || h.sink == nil {
		h.mu.Unlock()
		return 0, errors.New("Thread store is unavailable")
	}
	if _, running := h.active[threadID]; running {
		h.mu.Unlock()
		return 0, errors.New("Stop the active run before reverting this thread")
	}
	snap, err := h.db.GetThread(threadID)
	if err != nil {
		h.mu.Unlock()
		return 0, errors.New("Thread not found")
	}
	if err := validateThreadWorkspace(snap.Thread); err != nil {
		h.mu.Unlock()
		return 0, err
	}
	workspace := threadWorkspace(snap.Thread)
	if _, busy := h.gitWrites.Load(workspace); busy {
		h.mu.Unlock()
		return 0, errors.New("Wait for Git to finish before reverting this thread")
	}
	for activeID, activeWorkspace := range h.activeWorkspaces {
		if activeWorkspace == workspace {
			h.mu.Unlock()
			return 0, fmt.Errorf("Wait for thread %s to finish before reverting this thread", activeID)
		}
	}
	position := -1
	last := -1
	for i, turn := range snap.Turns {
		if turn.ID == turnID {
			position = i
		}
		if turn.Status != "reverted" {
			last = i
		}
	}
	if position < 0 || last < position || snap.Turns[position].Status == "reverted" {
		h.mu.Unlock()
		return 0, errors.New("This turn is unavailable or already reverted")
	}
	if snap.Turns[last].ID != latestTurnID {
		h.mu.Unlock()
		return 0, errors.New("The thread changed. Review the turns before confirming again")
	}
	target, expected := snap.Turns[position].CheckpointBefore, snap.Turns[last].CheckpointAfter
	providerEntry, ok := h.findProviderLocked(snap.Thread.Provider)
	if !ok {
		h.mu.Unlock()
		return 0, errors.New("Provider configuration is unavailable")
	}
	adapter := h.adapters[providerEntry.Kind]
	if adapter == nil || !adapter.Capabilities(snap.Thread.Model).Rollback {
		h.mu.Unlock()
		return 0, provider.ErrUnsupported
	}
	providerEntry.Model = snap.Thread.Model
	paths, err := checkpointRevertPaths(workspace, target, expected, snap.Turns, position)
	if err != nil {
		h.mu.Unlock()
		return 0, err
	}
	key := h.keys[providerEntry.ID]
	if key == "" && providerEntry.KeyEnv != "" {
		key = os.Getenv(providerEntry.KeyEnv)
	}
	cfg, err := h.sessionConfigFor(snap.Thread, providerEntry, key)
	if err != nil {
		h.mu.Unlock()
		return 0, err
	}
	ctx, cancel := context.WithTimeout(h.ctx, 90*time.Second)
	h.active[threadID] = cancel
	h.activeWorkspaces[threadID] = workspace
	h.mu.Unlock()
	defer func() {
		cancel()
		h.mu.Lock()
		delete(h.active, threadID)
		delete(h.activeWorkspaces, threadID)
		h.mu.Unlock()
	}()
	session, err := h.pool.Acquire(ctx, threadID, adapter, cfg, &threadSink{h: h, threadID: threadID})
	if err != nil {
		return 0, err
	}
	rollbackSession, ok := session.(provider.RollbackSession)
	if !ok {
		h.pool.Release(threadID, false)
		return 0, provider.ErrUnsupported
	}
	defer h.pool.Release(threadID, false)
	if len(paths) == 0 {
		return 0, errors.New("There are no file changes to undo")
	}
	safety, err := captureCheckpoint(workspace)
	if err != nil {
		return 0, err
	}
	ref := fmt.Sprintf("refs/hunklo/pre-rewind/%s/%d", threadID, time.Now().UnixNano())
	if _, err = git(workspace, "update-ref", ref, safety.Commit); err != nil {
		return 0, err
	}
	cleanup := true
	defer func() {
		if cleanup {
			_, _ = git(workspace, "update-ref", "-d", ref, safety.Commit)
		}
	}()
	alreadyRewound := false
	for _, item := range snap.Items {
		if item.TurnID != turnID || item.Kind != model.ItemError {
			continue
		}
		var payload model.ErrorPayload
		if json.Unmarshal(item.Payload, &payload) == nil && payload.Code == "rewind_failed" && payload.RewoundThrough == latestTurnID {
			alreadyRewound = true
			break
		}
	}
	if !alreadyRewound {
		if err = rollbackSession.Rollback(ctx, turnID); err != nil {
			return 0, fmt.Errorf("Conversation rollback failed: %w", err)
		}
	}
	recordFailure := func(err error) {
		h.recordItem(threadID, turnID, model.ItemError, model.ItemFailed, model.ErrorPayload{Code: "rewind_failed", Message: provider.TruncateText(err.Error()), RewoundThrough: latestTurnID})
	}
	if err = validateCheckpointPaths(workspace, target, expected, paths, snap.Turns[position:]); err != nil {
		failure := fmt.Errorf("Conversation rewound. Files changed during undo and were left in place: %w", err)
		recordFailure(failure)
		return 0, failure
	}
	if err = h.restoreTurnFiles(workspace, target, paths); err == nil {
		_, err = h.db.MarkTurnsReverted(threadID, turnID)
	}
	if err != nil {
		recovery := restoreTurnState(workspace, safety.Commit, safety.IndexTree, paths)
		message := "Conversation rewound. Files and staging restored to their state before undo"
		if recovery != nil {
			cleanup = false
			message = "Conversation rewound. File recovery failed. Safety snapshot: " + ref
		}
		failure := fmt.Errorf("%s: %w", message, errors.Join(err, recovery))
		recordFailure(failure)
		return 0, failure
	}
	return len(paths), nil
}

func (h *Harness) recordItem(threadID, turnID string, kind model.ItemKind, status model.ItemStatus, payload any) {
	if h.db == nil {
		return
	}
	id, err := newID()
	if err != nil {
		return
	}
	b, _ := json.Marshal(payload)
	_, _ = h.db.RecordCompletedItem(threadID, model.Item{
		ID:      id,
		TurnID:  turnID,
		Kind:    kind,
		Status:  status,
		Payload: b,
	})
}

func (h *Harness) recordError(threadID, turnID, msg, code, resetAt string) {
	h.recordItem(threadID, turnID, model.ItemError, model.ItemFailed, model.ErrorPayload{
		Message: provider.TruncateText(msg),
		Code:    code,
		ResetAt: resetAt,
	})
}

func (h *Harness) commitTurnComplete(threadID, turnID string, dec orchestrator.Decision) (*model.QueuedMessage, error) {
	if h.commitTurnCompleteFn != nil {
		return h.commitTurnCompleteFn(threadID, turnID, dec)
	}
	return h.sink.CommitTurnComplete(threadID, turnID, dec)
}

type threadSink struct {
	h        *Harness
	threadID string
}

func (s *threadSink) RemoteID(id string) {
	if s.h.db != nil && id != "" {
		_ = s.h.db.UpdateThreadRemoteID(s.threadID, id)
	}
}

func (s *threadSink) ItemStarted(item model.Item) {
	if s.h.db != nil {
		_, _ = s.h.db.StartItem(s.threadID, item)
	}
}

func (s *threadSink) ItemDelta(turnID, itemID, delta string) {
	if s.h.db != nil && delta != "" {
		_, _ = s.h.db.AppendItemDelta(s.threadID, turnID, itemID, delta)
	}
}

func (s *threadSink) ItemCompleted(item model.Item) {
	if s.h.db != nil {
		_, _ = s.h.db.CompleteItem(s.threadID, item)
	}
}

func (s *threadSink) ApprovalRequested(a model.Approval) {
	if s.h.db != nil {
		if a.ThreadID == "" {
			a.ThreadID = s.threadID
		}
		target := a.Command
		if len(a.Paths) > 0 {
			target = a.Paths[0]
		}
		if snap, err := s.h.db.GetThread(s.threadID); err == nil {
			settings := s.h.currentAppSettings()
			if action, rule, matched := settings.Permissions.Match(snap.Thread.Provider, a.Tool, target, snap.Thread.Repo); matched && (action == "allow" || action == "deny") {
				a.AutoDecision = action
				a.Rule = &rule
			}
		}
		_, err := s.h.db.RequestApproval(a)
		if err == nil {
			if a.AutoDecision != "" {
				s.h.autoResolveApproval(a)
			} else if s.h.OnNotify != nil {
				s.h.OnNotify(a.ThreadID, "approval")
			}
		}
	}
}

func (h *Harness) currentAppSettings() AppSettings {
	if h.db == nil {
		return model.DefaultAppSettings()
	}
	value, ok, err := h.db.GetSetting(appSettingsKey)
	if err != nil || !ok {
		return model.DefaultAppSettings()
	}
	var settings AppSettings
	if json.Unmarshal([]byte(value), &settings) != nil {
		return model.DefaultAppSettings()
	}
	return sanitizeAppSettings(settings)
}

func (s *threadSink) ApprovalResolved(id, decision string) {
}

func (s *threadSink) UsageUpdated(turnID string, u model.Usage) {
	if s.h.db == nil || s.h.sink == nil {
		return
	}
	s.h.mu.Lock()
	snap, err := s.h.db.GetThread(s.threadID)
	if err != nil {
		s.h.mu.Unlock()
		return
	}
	state := s.h.threadStateLocked(snap, threadWorkspace(snap.Thread))
	dec := orchestrator.Decide(state, orchestrator.CmdUsageUpdated{
		Now:    time.Now().UTC(),
		TurnID: turnID,
		Usage:  u,
	})
	s.h.mu.Unlock()
	_ = s.h.sink.CommitDecision(dec)
}

func (s *threadSink) Error(turnID, msg, code, resetAt string) {
	s.h.recordError(s.threadID, turnID, msg, code, resetAt)
}

type handoffSink struct {
	mu    sync.Mutex
	texts map[string]string
	order []string
}

func (s *handoffSink) RemoteID(string) {}

func (s *handoffSink) ItemStarted(item model.Item) {
	if item.Kind != model.ItemAssistantMessage {
		return
	}
	var p model.MessagePayload
	_ = json.Unmarshal(item.Payload, &p)
	s.mu.Lock()
	if _, ok := s.texts[item.ID]; !ok {
		s.order = append(s.order, item.ID)
	}
	s.texts[item.ID] = p.Text
	s.mu.Unlock()
}

func (s *handoffSink) ItemDelta(_, itemID, delta string) {
	s.mu.Lock()
	if _, ok := s.texts[itemID]; ok {
		s.texts[itemID] += delta
	}
	s.mu.Unlock()
}

func (s *handoffSink) ItemCompleted(item model.Item) {
	if item.Kind != model.ItemAssistantMessage {
		return
	}
	var p model.MessagePayload
	_ = json.Unmarshal(item.Payload, &p)
	s.mu.Lock()
	if _, ok := s.texts[item.ID]; !ok {
		s.order = append(s.order, item.ID)
	}
	if p.Text != "" {
		s.texts[item.ID] = p.Text
	}
	s.mu.Unlock()
}

func (s *handoffSink) ApprovalRequested(model.Approval)     {}
func (s *handoffSink) ApprovalResolved(string, string)      {}
func (s *handoffSink) UsageUpdated(string, model.Usage)     {}
func (s *handoffSink) Error(string, string, string, string) {}

func (s *handoffSink) summary() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	parts := make([]string, 0, len(s.order))
	for _, id := range s.order {
		if t := strings.TrimSpace(s.texts[id]); t != "" {
			parts = append(parts, t)
		}
	}
	return strings.TrimSpace(strings.Join(parts, "\n\n"))
}

func (h *Harness) sessionConfigFor(thread model.Thread, p Provider, key string) (provider.SessionConfig, error) {
	settings := h.appSettingsLocked()
	binary := p.Binary
	if p.Kind == "codex" || p.Kind == "claude" || p.Kind == "fake" || p.Kind == "acp" {
		resolved, err := executable(p.Binary)
		if err != nil {
			return provider.SessionConfig{}, err
		}
		binary = resolved
	}
	threadID := thread.ID
	mcpServers := make([]model.MCPServer, 0, len(settings.MCPServers))
	for _, server := range settings.MCPServers {
		if server.Enabled {
			mcpServers = append(mcpServers, server)
		}
	}
	helperBinary := ""
	var efforts []string
	if p.Kind == "claude" {
		helperBinary, _ = os.Executable()
		if known, ok := h.claudeEfforts.Load(binary); ok {
			efforts = known.(map[string][]string)[p.Model]
		}
	}
	return provider.SessionConfig{
		Turns:        h.db,
		ThreadID:     threadID,
		Workspace:    threadWorkspace(thread),
		RemoteID:     thread.RemoteID,
		ProviderID:   p.ID,
		ProviderName: p.Name,
		Kind:         p.Kind,
		Model:        p.Model,
		ProjectRoot:  thread.Repo,
		Permissions:  settings.Permissions,
		MCPServers:   mcpServers,
		HelperBinary: helperBinary,
		EffortLevels: efforts,
		CompactTurn:  func() error { return h.compactClaudeThread(threadID) },
		PermissionDecision: func(tool, target string) string {
			return h.permissionDecision(thread, tool, target)
		},
		Binary:   binary,
		Args:     p.Args,
		Scenario: p.Scenario,
		BaseURL:  p.BaseURL,
		APIKey:   key,
		Env:      cliEnvironment(),
		LoadMessages: func() ([]json.RawMessage, error) {
			if h.db == nil {
				return nil, nil
			}
			return h.db.LoadThreadMessages(threadID)
		},
		SaveMessages: func(msgs []json.RawMessage) error {
			if h.db == nil {
				return nil
			}
			return h.db.SaveThreadMessages(threadID, msgs)
		},
		GitDiff:   agentGitDiff,
		ListFiles: agentListFiles,
	}, nil
}

func (h *Harness) permissionDecision(thread model.Thread, tool, target string) string {
	if h.db == nil {
		return ""
	}
	value, ok, err := h.db.GetSetting(appSettingsKey)
	if err != nil || !ok {
		return ""
	}
	var settings AppSettings
	if json.Unmarshal([]byte(value), &settings) != nil {
		return ""
	}
	return sanitizeAppSettings(settings).Permissions.Decision(thread.Provider, tool, target, thread.Repo)
}

func (h *Harness) runHandoffSummary(ctx context.Context, t model.Thread, oldProvider Provider, oldKey string, existingItems []model.Item) string {
	adapter := h.adapters[oldProvider.Kind]
	if adapter != nil {
		if cfg, err := h.sessionConfigFor(t, oldProvider, oldKey); err == nil {
			cfg.Turns = nil
			canRun := oldProvider.Kind != "acp"
			if oldProvider.Kind == "openai" || oldProvider.Kind == "openai-compatible" || oldProvider.Kind == "anthropic" {
				canRun = oldProvider.Model != "" && (oldKey != "" || loopbackProvider(oldProvider))
			}
			if canRun {
				hctx, cancel := context.WithTimeout(ctx, 20*time.Second)
				collector := &handoffSink{texts: map[string]string{}}
				sess, openErr := adapter.Open(hctx, cfg, collector)
				if openErr == nil {
					_ = sess.SendTurn(hctx, provider.TurnInput{
						TurnID:        "handoff-" + provider.NewID(),
						Prompt:        "Summarize our conversation so far, including the original goal, changes made, and current status, in a concise handoff note for another coding agent. Do not modify files.",
						Settings:      model.TurnSettings{Mode: "plan"},
						Model:         oldProvider.Model,
						MaxToolRounds: 1,
					})
					_ = sess.Close()
				}
				cancel()
				if summary := collector.summary(); summary != "" {
					return provider.TruncateText(summary)
				}
			}
		}
	}
	var parts []string
	if t.Title != "" {
		parts = append(parts, "Thread: "+t.Title)
	}
	for i := len(existingItems) - 1; i >= 0; i-- {
		if existingItems[i].Kind == model.ItemAssistantMessage {
			var p model.MessagePayload
			if json.Unmarshal(existingItems[i].Payload, &p) == nil && strings.TrimSpace(p.Text) != "" {
				parts = append(parts, "Last response: "+strings.TrimSpace(p.Text))
				break
			}
		}
	}
	if len(parts) == 0 {
		return "Continuing thread with a new provider."
	}
	return provider.TruncateText(strings.Join(parts, "\n\n"))
}

func (h *Harness) threadStateLocked(snap ThreadSnapshot, workspace string) orchestrator.ThreadState {
	busyBy := ""
	for tid, ws := range h.activeWorkspaces {
		if ws == workspace {
			busyBy = tid
			break
		}
	}
	_, gitLocked := h.gitWrites.Load(workspace)
	return orchestrator.StateFromSnapshot(snap, busyBy, gitLocked)
}

func (h *Harness) findProviderLocked(ref string) (Provider, bool) {
	trimmed := strings.TrimSpace(ref)
	if trimmed == "" {
		return Provider{}, false
	}
	for _, p := range h.providers {
		if p.ID == trimmed {
			return p, true
		}
	}
	lower := strings.ToLower(trimmed)
	for _, p := range h.providers {
		if strings.ToLower(p.Name) == lower || strings.ToLower(p.Kind) == lower {
			return p, true
		}
	}
	return Provider{}, false
}

func (h *Harness) SendThread(req ThreadSendRequest) (ThreadSnapshot, error) {
	root, err := Root(req.Repo)
	if err != nil {
		return ThreadSnapshot{}, err
	}
	if strings.TrimSpace(req.Prompt) == "" || model.TurnInputSize(req.Prompt, req.Attachments) > 64000 {
		return ThreadSnapshot{}, orchestrator.ErrEmptyPrompt
	}
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Agent harness is shutting down")
	}
	if h.loadErr != nil {
		err := h.loadErr
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	if h.db == nil || h.sink == nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Thread store is unavailable")
	}

	var existing *ThreadSnapshot
	if req.ID != "" {
		snap, err := h.db.GetThread(req.ID)
		if err != nil || snap.Thread.Repo != root {
			h.mu.Unlock()
			return ThreadSnapshot{}, errors.New("Thread not found in this repository")
		}
		if snap.Thread.Archived {
			h.mu.Unlock()
			return ThreadSnapshot{}, errors.New("Cannot send a message to an archived thread")
		}
		if req.Provider == "" {
			req.Provider = snap.Thread.Provider
		}
		if err := validateThreadWorkspace(snap.Thread); err != nil {
			h.mu.Unlock()
			return ThreadSnapshot{}, err
		}
		existing = &snap
	}

	requestedPath := root
	if existing != nil {
		requestedPath = threadWorkspace(existing.Thread)
	} else if req.Isolated {
		requestedPath = ""
	}
	if requestedPath != "" && (existing == nil || !orchestrator.IsActiveStatus(existing.Thread.Status)) {
		var checkSnap ThreadSnapshot
		if existing != nil {
			checkSnap = *existing
		} else {
			checkSnap.Thread.Status = model.ThreadIdle
		}
		lockState := h.threadStateLocked(checkSnap, requestedPath)
		if lockDec := orchestrator.Decide(lockState, orchestrator.CmdSend{
			Now:    time.Now().UTC(),
			Prompt: req.Prompt,
		}); lockDec.Err != nil {
			h.mu.Unlock()
			return ThreadSnapshot{}, lockDec.Err
		}
	}

	appCfg := h.appSettingsLocked()
	if strings.TrimSpace(req.Provider) == "" && appCfg.Provider != "" {
		req.Provider = appCfg.Provider
	}
	if strings.TrimSpace(req.Settings.Mode) == "" {
		req.Settings.Mode = appCfg.Mode
	}
	selectedProvider, foundProvider := h.findProviderLocked(req.Provider)
	if !foundProvider {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Choose a provider")
	}
	adapter := h.adapters[selectedProvider.Kind]
	if adapter == nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Unsupported provider kind")
	}

	testCmd := appCfg.TestCommand
	if appCfg.TestCommands != nil {
		if repoCmd := strings.TrimSpace(appCfg.TestCommands[root]); repoCmd != "" {
			testCmd = repoCmd
		}
	}
	slash, slashErr := orchestrator.ParseSlashCommand(req.Prompt, adapter.Capabilities(selectedProvider.Binary), testCmd)
	if slashErr != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, slashErr
	}
	if slash.Action == orchestrator.SlashCompact {
		if existing == nil {
			h.mu.Unlock()
			return ThreadSnapshot{}, errors.New("No active thread to compact")
		}
		if selectedProvider.Kind == "claude" {
			if existing.Thread.Provider != selectedProvider.ID || existing.Thread.RemoteID == "" {
				h.mu.Unlock()
				return ThreadSnapshot{}, errors.New("No Claude conversation to compact")
			}
			slash.Prompt = "/compact"
		} else {
			threadID := existing.Thread.ID
			h.mu.Unlock()
			if err := h.CompactThread(threadID); err != nil {
				return ThreadSnapshot{}, err
			}
			return h.GetThread(threadID)
		}
	}
	if slash.Action == orchestrator.SlashHandoff {
		target, ok := h.findProviderLocked(slash.TargetProvider)
		if !ok {
			h.mu.Unlock()
			return ThreadSnapshot{}, fmt.Errorf("Unknown provider %q", slash.TargetProvider)
		}
		selectedProvider = target
		adapter = h.adapters[selectedProvider.Kind]
		if adapter == nil {
			h.mu.Unlock()
			return ThreadSnapshot{}, errors.New("Unsupported provider kind")
		}
		req.Provider = selectedProvider.ID
		req.Model = nil
		req.Prompt = slash.Prompt
	} else {
		req.Prompt = slash.Prompt
		if slash.ModeOverride != "" {
			req.Settings.Mode = slash.ModeOverride
		}
	}

	if req.Model != nil {
		if m := strings.TrimSpace(*req.Model); m != "" {
			selectedProvider.Model = m
		}
	} else if existing != nil && selectedProvider.ID == existing.Thread.Provider && existing.Thread.Model != "" {
		selectedProvider.Model = existing.Thread.Model
	}
	if err := validateAttachments(req.Attachments, adapter.Capabilities(selectedProvider.Model).Images); err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	key := h.keys[selectedProvider.ID]
	if key == "" {
		key = os.Getenv(selectedProvider.KeyEnv)
	}
	if selectedProvider.Kind == "openai" || selectedProvider.Kind == "openai-compatible" || selectedProvider.Kind == "anthropic" {
		if selectedProvider.Model == "" || (key == "" && !loopbackProvider(selectedProvider)) {
			h.mu.Unlock()
			return ThreadSnapshot{}, errors.New("Configure a model and API key in Providers first")
		}
	} else if _, err := executable(selectedProvider.Binary); err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}

	queueID, err := newID()
	if err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	turnID, err := newID()
	if err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	userItemID, err := newID()
	if err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}

	var preState orchestrator.ThreadState
	if existing != nil {
		preState = h.threadStateLocked(*existing, requestedPath)
	} else {
		var dummySnap ThreadSnapshot
		dummySnap.Thread.Status = model.ThreadIdle
		preState = h.threadStateLocked(dummySnap, requestedPath)
	}
	if requestedPath == "" {
		preState.GitWriteLocked = false
		preState.WorkspaceBusyBy = ""
	}

	dec := orchestrator.Decide(preState, orchestrator.CmdSend{
		Now:         time.Now().UTC(),
		TurnID:      turnID,
		UserItemID:  userItemID,
		QueueID:     queueID,
		Provider:    selectedProvider.ID,
		Model:       selectedProvider.Model,
		ModelPtr:    req.Model,
		Prompt:      req.Prompt,
		Attachments: req.Attachments,
		Settings:    req.Settings,
	})
	if dec.Err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, dec.Err
	}
	if dec.Queued != nil {
		err := h.sink.CommitDecision(dec)
		h.mu.Unlock()
		if err != nil {
			return ThreadSnapshot{}, err
		}
		return h.db.GetThread(existing.Thread.ID)
	}

	var handoffProvider *Provider
	var handoffKey string
	var handoffOldThread model.Thread
	var existingItems []model.Item
	preparing := false
	var thread model.Thread
	if existing == nil {
		id, err := newID()
		if err != nil {
			h.mu.Unlock()
			return ThreadSnapshot{}, err
		}
		titleRunes := []rune(strings.TrimSpace(req.Prompt))
		if len(titleRunes) > 70 {
			titleRunes = titleRunes[:70]
		}
		thread = model.Thread{
			ID:       id,
			Repo:     root,
			Title:    string(titleRunes),
			Provider: selectedProvider.ID,
			Model:    selectedProvider.Model,
			Status:   model.ThreadStarting,
			Settings: req.Settings,
		}
		if req.Isolated {
			h.wg.Add(1)
			preparing = true
			h.mu.Unlock()
			worktree, branch, base, err := h.createSessionWorktree(h.ctx, root, thread.ID)
			h.mu.Lock()
			if err != nil {
				h.mu.Unlock()
				h.wg.Done()
				return ThreadSnapshot{}, err
			}
			if h.closed || h.ctx.Err() != nil {
				h.mu.Unlock()
				cleanupErr := cleanupCreatedWorktree(root, worktree, branch, base)
				h.wg.Done()
				if cleanupErr != nil {
					return ThreadSnapshot{}, fmt.Errorf("Agent harness is shutting down; worktree remains at %s: %w", worktree, cleanupErr)
				}
				return ThreadSnapshot{}, errors.New("Agent harness is shutting down")
			}
			thread.Worktree = worktree
			thread.Branch = branch
			thread.BaseCommit = base
		}
		created, _, err := h.db.CreateThread(thread)
		if err != nil {
			h.mu.Unlock()
			if preparing {
				if cleanupErr := cleanupCreatedWorktree(root, thread.Worktree, thread.Branch, thread.BaseCommit); cleanupErr != nil {
					err = fmt.Errorf("Save thread: %v; worktree remains at %s: %w", err, thread.Worktree, cleanupErr)
				}
				h.wg.Done()
			}
			return ThreadSnapshot{}, err
		}
		thread = created
	} else {
		thread = existing.Thread
		if thread.Provider != "" && thread.Provider != selectedProvider.ID {
			handoffOldThread = thread
			existingItems = existing.Items
			for _, p := range h.providers {
				if p.ID == thread.Provider {
					cp := p
					if thread.Model != "" {
						cp.Model = thread.Model
					}
					handoffProvider = &cp
					handoffKey = h.keys[cp.ID]
					if handoffKey == "" {
						handoffKey = os.Getenv(cp.KeyEnv)
					}
					break
				}
			}
			if handoffProvider == nil {
				cp := Provider{ID: thread.Provider, Name: thread.Provider}
				handoffProvider = &cp
			}
		}
	}

	return h.startAndLaunchLocked(
		thread,
		turnID,
		userItemID,
		selectedProvider,
		adapter,
		key,
		req.Prompt,
		req.Attachments,
		req.Settings,
		appCfg.Retry,
		handoffProvider,
		handoffKey,
		handoffOldThread,
		existingItems,
		preparing,
	)
}

func (h *Harness) ContinueThread(id string) (ThreadSnapshot, error) {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Agent harness is shutting down")
	}
	if h.db == nil || h.sink == nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Thread store is unavailable")
	}
	snap, err := h.db.GetThread(id)
	if err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Thread not found")
	}
	if err := validateThreadWorkspace(snap.Thread); err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	turnID, err := newID()
	if err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	userItemID, err := newID()
	if err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	state := h.threadStateLocked(snap, threadWorkspace(snap.Thread))
	dec := orchestrator.Decide(state, orchestrator.CmdContinue{
		Now:        time.Now().UTC(),
		TurnID:     turnID,
		UserItemID: userItemID,
		Settings:   snap.Thread.Settings,
	})
	if dec.Err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, dec.Err
	}
	selectedProvider, ok := h.findProviderLocked(snap.Thread.Provider)
	if !ok {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Choose a provider")
	}
	if snap.Thread.Model != "" {
		selectedProvider.Model = snap.Thread.Model
	}
	adapter := h.adapters[selectedProvider.Kind]
	if adapter == nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Unsupported provider kind")
	}
	key := h.keys[selectedProvider.ID]
	if key == "" {
		key = os.Getenv(selectedProvider.KeyEnv)
	}
	appCfg := h.appSettingsLocked()
	prompt := "Continue from where you paused."
	return h.startAndLaunchLocked(
		snap.Thread,
		turnID,
		userItemID,
		selectedProvider,
		adapter,
		key,
		prompt,
		nil,
		dec.Next.Thread.Settings,
		appCfg.Retry,
		nil,
		"",
		model.Thread{},
		nil,
		false,
	)
}

func (h *Harness) startAndLaunchLocked(
	thread model.Thread,
	turnID, userItemID string,
	selectedProvider Provider,
	adapter provider.Adapter,
	key, prompt string,
	reqAttachments []model.Attachment,
	settings model.TurnSettings,
	retryEnabled bool,
	handoffProvider *Provider,
	handoffKey string,
	handoffOldThread model.Thread,
	existingItems []model.Item,
	preparing bool,
) (ThreadSnapshot, error) {
	checkpoint, err := CreateCheckpoint(threadWorkspace(thread), thread.ID, turnID, "before")
	if err != nil {
		h.mu.Unlock()
		if preparing {
			h.wg.Done()
		}
		return ThreadSnapshot{}, fmt.Errorf("Create before-turn checkpoint: %w", err)
	}
	userPayload, _ := json.Marshal(model.MessagePayload{Text: prompt, Attachments: reqAttachments})
	_, err = h.sink.CommitTurnStart(
		model.Turn{ID: turnID, ThreadID: thread.ID},
		model.Item{ID: userItemID, TurnID: turnID, Kind: model.ItemUserMessage, Status: model.ItemCompleted, Payload: userPayload},
		selectedProvider.ID,
		selectedProvider.Model,
		settings,
	)
	if err != nil {
		_, _ = git(threadWorkspace(thread), "update-ref", "-d", checkpoint.Ref, checkpoint.Commit)
		h.mu.Unlock()
		if preparing {
			h.wg.Done()
		}
		return ThreadSnapshot{}, err
	}
	if _, err = h.db.SaveCheckpoint(checkpoint); err != nil {
		_, _ = git(threadWorkspace(thread), "update-ref", "-d", checkpoint.Ref, checkpoint.Commit)
		_, _ = h.db.CompleteTurn(thread.ID, turnID, "failed", model.ThreadFailed, model.Usage{})
		h.mu.Unlock()
		if preparing {
			h.wg.Done()
		}
		return ThreadSnapshot{}, err
	}

	ctx, cancel := context.WithCancel(h.ctx)
	h.active[thread.ID] = cancel
	h.activeWorkspaces[thread.ID] = threadWorkspace(thread)
	if !preparing {
		h.wg.Add(1)
	}
	snap, snapErr := h.db.GetThread(thread.ID)
	retryDelay := h.retryDelay
	h.mu.Unlock()
	if snapErr != nil {
		cancel()
		h.mu.Lock()
		delete(h.active, thread.ID)
		delete(h.activeWorkspaces, thread.ID)
		h.mu.Unlock()
		h.wg.Done()
		return ThreadSnapshot{}, snapErr
	}

	threadCopy := snap.Thread
	attachments := append([]model.Attachment(nil), reqAttachments...)

	go func() {
		defer h.wg.Done()
		turnPrompt := prompt
		if handoffProvider != nil {
			h.pool.Evict(threadCopy.ID)
			summary := h.runHandoffSummary(ctx, handoffOldThread, *handoffProvider, handoffKey, existingItems)
			threadCopy.RemoteID = ""
			_ = h.db.UpdateThreadRemoteID(threadCopy.ID, "")
			_ = h.db.SaveThreadMessages(threadCopy.ID, nil)
			h.recordItem(threadCopy.ID, turnID, model.ItemHandoff, model.ItemCompleted, model.HandoffPayload{
				FromProvider: handoffProvider.Name,
				ToProvider:   selectedProvider.Name,
				FromModel:    handoffOldThread.Model,
				ToModel:      selectedProvider.Model,
				Summary:      summary,
			})
			turnPrompt = fmt.Sprintf("Handoff summary from %s:\n%s\n\nCurrent user request:\n%s", handoffProvider.Name, summary, prompt)
		}

		runErr := orchestrator.RunWithRetry(ctx, retryEnabled, 2, retryDelay, func(attempt int) error {
			if attempt > 0 {
				h.pool.Evict(threadCopy.ID)
			}
			cfg, cfgErr := h.sessionConfigFor(threadCopy, selectedProvider, key)
			if cfgErr != nil {
				return cfgErr
			}
			sink := &threadSink{h: h, threadID: threadCopy.ID}
			sess, openErr := h.pool.Acquire(ctx, threadCopy.ID, adapter, cfg, sink)
			if openErr != nil {
				return openErr
			}
			err := sess.SendTurn(ctx, provider.TurnInput{
				TurnID:      turnID,
				Prompt:      turnPrompt,
				Attachments: attachments,
				Settings:    settings,
				Model:       selectedProvider.Model,
			})
			broken := false
			if err != nil && ctx.Err() == nil {
				lower := strings.ToLower(err.Error())
				if strings.Contains(lower, "exited") || strings.Contains(lower, "closed") || strings.Contains(lower, "broken pipe") || orchestrator.ClassifyError(err, time.Now().UTC()).Transient {
					broken = true
				}
			}
			h.pool.Release(threadCopy.ID, broken)
			return err
		})

		ctxCanceled := ctx.Err() != nil
		cancel()
		errItemID, _ := newID()
		h.mu.Lock()
		latestSnap, snapErr := h.db.GetThread(threadCopy.ID)
		if snapErr != nil {
			delete(h.active, threadCopy.ID)
			delete(h.activeWorkspaces, threadCopy.ID)
			h.mu.Unlock()
			return
		}
		state := h.threadStateLocked(latestSnap, threadWorkspace(latestSnap.Thread))
		dec := orchestrator.Decide(state, orchestrator.CmdTurnFinished{
			Now:       time.Now().UTC(),
			TurnID:    turnID,
			Err:       runErr,
			Canceled:  ctxCanceled,
			ErrorItem: errItemID,
		})
		closed := h.closed

		popped, commitErr := h.commitTurnComplete(threadCopy.ID, turnID, dec)
		if commitErr != nil {
			h.recordError(threadCopy.ID, turnID, "The turn could not be saved", "turn_persist_failed", "")
			_, _ = h.db.CompleteTurn(threadCopy.ID, turnID, "failed", model.ThreadFailed, model.Usage{})
			delete(h.active, threadCopy.ID)
			delete(h.activeWorkspaces, threadCopy.ID)
			h.mu.Unlock()
			return
		}
		checkpoint, checkpointErr := CreateCheckpoint(threadWorkspace(threadCopy), threadCopy.ID, turnID, "after")
		if checkpointErr == nil {
			_, checkpointErr = h.db.SaveCheckpoint(checkpoint)
			if checkpointErr != nil {
				_, _ = git(threadWorkspace(threadCopy), "update-ref", "-d", checkpoint.Ref, checkpoint.Commit)
			}
		}
		if checkpointErr != nil {
			h.recordError(threadCopy.ID, turnID, "The turn completed, but its after-turn checkpoint could not be saved: "+checkpointErr.Error(), "checkpoint_failed", "")
		}
		delete(h.active, threadCopy.ID)
		delete(h.activeWorkspaces, threadCopy.ID)
		h.mu.Unlock()
		orchestrator.DispatchEffects(dec.Effects, orchestrator.EffectHandlers{
			Notify: h.OnNotify,
		})

		if popped != nil && !closed {
			h.wg.Add(1)
			go func(q model.QueuedMessage) {
				defer h.wg.Done()
				_, _ = h.SendThread(ThreadSendRequest{
					Repo:        threadCopy.Repo,
					ID:          threadCopy.ID,
					Provider:    q.Provider,
					Model:       q.Model,
					Prompt:      q.Prompt,
					Attachments: q.Attachments,
					Settings:    q.Settings,
				})
			}(*popped)
		}
	}()
	return snap, nil
}

func threadWorkspace(t model.Thread) string {
	if t.Worktree != "" {
		return t.Worktree
	}
	return t.Repo
}

func validateThreadWorkspace(t model.Thread) error {
	if t.Worktree == "" && t.Branch == "" && t.BaseCommit == "" {
		return nil
	}
	return validateTaskWorktree(t.Repo, t.Worktree, t.Branch, t.BaseCommit)
}

func (h *Harness) InterruptThread(id string) error {
	h.mu.Lock()
	cancel := h.active[id]
	h.mu.Unlock()
	if cancel != nil {
		cancel()
		return nil
	}
	return errors.New("Thread is not running")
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
	h.pool.Close()
	if h.db != nil {
		_ = h.db.Close()
	}
}

func (h *Harness) checkpointGC() {
	defer h.wg.Done()
	prune := func() {
		threads, err := h.db.ListThreads("", true)
		if err != nil {
			return
		}
		repos := make(map[string]struct{}, len(threads.Threads))
		if h.store != nil {
			for _, repo := range h.store.Preferences().Recent {
				repos[repo] = struct{}{}
			}
		}
		for _, thread := range threads.Threads {
			repos[thread.Repo] = struct{}{}
		}
		cutoff := time.Now().UTC().Add(-30 * 24 * time.Hour)
		for repo := range repos {
			_ = GCCheckpointRefs(repo, "", cutoff)
		}
		_, _ = h.db.PruneCheckpoints(cutoff)
	}
	prune()
	ticker := time.NewTicker(24 * time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-h.ctx.Done():
			return
		case <-ticker.C:
			prune()
		}
	}
}
