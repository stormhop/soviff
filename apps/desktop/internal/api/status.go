package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/resources"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

func (a *API) statusRoute(ctx context.Context, route string, r Request) (any, error) {
	if a.Harness == nil || a.Harness.db == nil || a.Store == nil {
		return nil, errors.New("Workspace store unavailable")
	}
	switch route {
	case "status/blame":
		return a.statusBlame(ctx, r)
	case "resources/read":
		return a.resourceSnapshot(ctx)
	case "resources/end":
		return a.endObserved(ctx, r)
	case "accounts/manage":
		if r.Action == "" || r.Action == "list" || r.Provider == "codex" || r.Provider == "claude" || r.Provider == "antigravity" {
			return a.accountsRoute(ctx, r)
		}
	case "usage/read":
		if r.Provider == "antigravity" || r.Provider == "codex" || r.Provider == "claude" {
			return a.readUsage(ctx, r)
		}
	case "usage/reset":
		if r.Provider == "codex" {
			return a.resetCodexUsage(ctx, r.UsageReset)
		}
	}
	return nil, errors.New("Unknown provider")
}

func (h *Harness) syncAwakeLocked() {
	if h.awake.Native != nil {
		working := false
		if h.awakeMode == "agent" && len(h.active) > 0 && h.db != nil {
			working = h.db.HasWorkingChat()
		}
		mode := h.awakeMode
		if h.closed {
			mode = "off"
		}
		if err := h.awake.Update(mode, working); err != nil {
			log.Print(err)
		}
	}
}
func (h *Harness) accountCatalog() (accounts.Catalog, error) {
	var c accounts.Catalog
	raw, ok, err := h.db.GetSetting("providerAccounts")
	if err == nil && ok {
		err = json.Unmarshal([]byte(raw), &c)
	}
	if c.Active == nil {
		c.Active = map[string]string{}
	}
	return c, err
}
func (a *API) accountsRoute(ctx context.Context, r Request) (any, error) {
	h := a.Harness
	if r.Provider == "antigravity" {
		switch r.Action {
		case "chat-auth-read", "chat-auth-detect":
			p, ok := h.antigravityProvider()
			if !ok {
				return nil, errors.New("Antigravity is unavailable")
			}
			return h.antigravityAuthState(ctx, p)
		case "chat-auth-save":
			config := AntigravityChatAuthConfig{Method: "oauth-personal"}
			if r.AuthConfig != nil {
				config = *r.AuthConfig
			}
			if err := h.saveAntigravityChatAuth(config); err != nil {
				return nil, err
			}
			p, ok := h.antigravityProvider()
			if !ok {
				return nil, errors.New("Antigravity is unavailable")
			}
			return h.antigravityAuthState(ctx, p)
		case "chat-api-key-save":
			key := strings.TrimSpace(r.Text)
			if err := validateAntigravityAPIKey(ctx, key, nil); err != nil {
				return nil, err
			}
			if err := tracker.DefaultSecretStore.Save(ctx, antigravityAPIKeyService, antigravityAPIKeyAccount, key); err != nil {
				return nil, errors.New("Gemini API key could not be saved in Keychain")
			}
			p, ok := h.antigravityProvider()
			if !ok {
				return nil, errors.New("Antigravity is unavailable")
			}
			return h.antigravityAuthState(ctx, p)
		case "chat-api-key-clear":
			if tracker.DefaultSecretStore.Has(ctx, antigravityAPIKeyService, antigravityAPIKeyAccount) {
				if err := tracker.DefaultSecretStore.Delete(ctx, antigravityAPIKeyService, antigravityAPIKeyAccount); err != nil {
					return nil, errors.New("Gemini API key could not be removed from Keychain")
				}
			}
			p, ok := h.antigravityProvider()
			if !ok {
				return nil, errors.New("Antigravity is unavailable")
			}
			return h.antigravityAuthState(ctx, p)
		}
	}
	switch r.Action {
	case "pending-sign-in", "sign-in-status", "sign-in-answer", "sign-in-cancel":
		return h.accountSignInAction(r)
	case "check", "read-system-identity", "login-command", "sign-in-active", "sign-in", "add-and-sign-in":
		return h.accountConnection(ctx, r, func(from, to string) {
			a.moveAccountTerminals(ctx, r.Provider, from, to)
		})
	}
	h.accountsMu.Lock()
	defer h.accountsMu.Unlock()
	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	if r.Provider == "antigravity" && r.Action == "save-current-account" {
		return h.saveCurrentAntigravityAccount(ctx, &c, r.Name)
	}
	i := slices.IndexFunc(c.Accounts, func(v accounts.Account) bool { return v.Provider == r.Provider && v.ID == r.ID })
	switch r.Action {
	case "", "list":
		if r.Provider == "antigravity" {
			p, ok := h.antigravityProvider()
			if ok {
				h.enrichAntigravityAccountEmails(ctx, p, &c)
			}
		}
		return c, nil
	case "add":
		_, err = h.addAccount(&c, r.Provider, r.Name)
		return c, err
	case "select":
		previousAccount := c.Active[r.Provider]
		if r.ID != "" && i < 0 {
			return nil, errors.New("Unknown account")
		}
		var rollbackNative func() error
		if r.Provider == "antigravity" && r.ID != previousAccount {
			rollbackNative, err = h.selectAntigravityNativeAccount(ctx, &c, r.ID)
			if err != nil {
				return nil, err
			}
		}
		c.Active[r.Provider] = r.ID
		if err := h.saveAccountCatalog(c); err != nil {
			if rollbackNative != nil {
				return nil, errors.Join(err, rollbackNative())
			}
			return nil, err
		}
		a.moveAccountTerminals(ctx, r.Provider, previousAccount, r.ID)
		busy := h.pool.ReleaseOffAccount(r.Provider, r.ID)
		h.retriggerAccountRetries(r.Provider)
		return map[string]any{"accounts": c.Accounts, "active": c.Active, "busyThreads": busy}, nil
	case "rename":
		if i < 0 || strings.TrimSpace(r.Name) == "" {
			return nil, errors.New("Invalid account name")
		}
		c.Accounts[i].Name = strings.TrimSpace(r.Name)
	case "remove":
		if i < 0 {
			return nil, errors.New("Unknown account")
		}
		if flow := h.accountSignIns[r.Provider]; flow != nil && flow.AccountID == r.ID && flow.Phase == "waiting" {
			return nil, errors.New("Cancel sign-in before removing this account")
		}
		c.Accounts = slices.Delete(c.Accounts, i, i+1)
		if c.Active[r.Provider] == r.ID {
			delete(c.Active, r.Provider)
		}
		_ = h.pool.ReleaseOffAccount(r.Provider, c.Active[r.Provider])
	default:
		return nil, errors.New("Unknown account action")
	}
	if err != nil {
		return nil, err
	}
	return c, h.saveAccountCatalog(c)
}

func (h *Harness) saveAccountCatalog(c accounts.Catalog) error {
	data, err := json.Marshal(c)
	if err == nil {
		err = h.db.SetAppSettings("providerAccounts", string(data))
	}
	return err
}

func (h *Harness) publishLimits(key string) {
	h.publishProviderUsage(key, false)
}

func (h *Harness) publishProviderUsage(key string, authChanged bool) {
	if windows := h.limits.Get(key); len(windows) > 0 {
		if err := h.db.RecordUsageWindows(key, windows, time.Now()); err != nil {
			log.Print(err)
		}
	}
	_ = h.db.TerminalEvent("usage.updated", map[string]any{"scope": "provider", "key": key, "authChanged": authChanged})
}

var (
	antigravityUsageTimeout  = 20 * time.Second
	codexLiveUsageTimeout    = 5 * time.Second
	codexProbeUsageTimeout   = 15 * time.Second
	codexResetCreditsTimeout = 6 * time.Second
)

func usageProviderDisplayName(kind string) string {
	switch kind {
	case "codex":
		return "Codex"
	case "claude":
		return "Claude"
	case "antigravity":
		return "Antigravity"
	default:
		return kind
	}
}

func usageRefreshError(kind string, parentCtx context.Context, err error) error {
	if err == nil {
		return nil
	}
	if parentCtx != nil && parentCtx.Err() != nil {
		return parentCtx.Err()
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return withErrorCode("usage_timeout", fmt.Errorf("%s usage refresh timed out", usageProviderDisplayName(kind)))
	}
	return err
}

var terminalEscape = regexp.MustCompile("\x1b\\[[0-9;?]*[A-Za-z]")

func antigravityUsageFailure(err error, outputs ...string) error {
	for _, output := range outputs {
		detail := strings.Join(strings.Fields(terminalEscape.ReplaceAllString(output, "")), " ")
		detail = strings.TrimSpace(strings.TrimPrefix(detail, "Error:"))
		if detail == "" {
			continue
		}
		if text := []rune(detail); len(text) > 400 {
			detail = string(text[:399]) + "…"
		}
		return withErrorCode("usage_agent_reported", errors.New(detail))
	}
	return fmt.Errorf("agy usage --json failed: %w", err)
}

func (h *Harness) readAntigravityUsage(ctx context.Context, c accounts.Catalog, key string) error {
	p, ok := h.antigravityProvider()
	if !ok {
		return errors.New("Antigravity is not configured")
	}
	path, err := h.agentExecutable(p)
	if err != nil {
		return err
	}
	cmdCtx, cancel := context.WithTimeout(ctx, antigravityUsageTimeout)
	defer cancel()
	cmd := provider.CommandContext(cmdCtx, path, "usage", "--json")
	hideCmdWindow(cmd)
	cmd.Env, _, err = c.Environment(h.store.Dir, "antigravity", h.providerCLIEnvironment(p, path))
	if err != nil {
		return err
	}
	cmd.Env = append(cmd.Env, "AGY_CLI_DISABLE_AUTO_UPDATE=true")
	cmd.WaitDelay = time.Second
	output := limitedBuffer{limit: 512 * 1024}
	diagnostics := limitedBuffer{limit: 64 * 1024}
	cmd.Stdout, cmd.Stderr = &output, &diagnostics
	if err := cmd.Run(); err != nil {
		if cmdCtx.Err() != nil {
			return usageRefreshError("antigravity", ctx, cmdCtx.Err())
		}
		detail := strings.ToLower(diagnostics.data.String() + "\n" + output.data.String())
		if strings.Contains(detail, "sign in") || strings.Contains(detail, "authentication required") {
			if h.limits.RequireSignIn(key) {
				h.publishProviderUsage(key, true)
			}
			return nil
		}
		if strings.Contains(detail, "no quota summary is available for this account") {
			if h.limits.Put(key, nil) {
				h.publishLimits(key)
			}
			return nil
		}
		return antigravityUsageFailure(err, diagnostics.data.String(), output.data.String())
	}
	windows, err := usage.ParseAntigravity(output.data.Bytes())
	if err != nil {
		return err
	}
	_, _, _, wasSignedOut := h.limits.Snapshot(key)
	if h.limits.Put(key, windows) {
		h.publishProviderUsage(key, wasSignedOut)
	}
	return nil
}

func (a *API) readUsage(ctx context.Context, r Request) (any, error) {
	h := a.Harness
	if r.Action == "poll" || r.Action == "refresh" {
		if err := h.refreshUsage(ctx, r.Provider, r.Action == "refresh"); err != nil {
			return nil, err
		}
	}
	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	return h.usageSnapshot(r.Provider, c), nil
}

func (h *Harness) WakeUsage() {
	select {
	case h.usageWake <- struct{}{}:
	default:
	}
}

func (h *Harness) WatchUsage() {
	h.wg.Go(func() {
		var timer <-chan time.Time
		for {
			select {
			case <-h.ctx.Done():
				return
			case <-timer:
			case <-h.usageWake:
			}
			timer = nil
			if next := h.pollDueUsage(); !next.IsZero() {
				timer = time.After(time.Until(next))
			}
		}
	})
}

func (h *Harness) pollDueUsage() time.Time {
	c, err := h.accountCatalog()
	if err != nil {
		return time.Now().Add(30 * time.Second)
	}
	settings := h.currentAppSettings()
	var earliest time.Time
	var pending sync.WaitGroup
	for _, kind := range []string{"codex", "claude", "antigravity"} {
		next := h.limits.NextPoll(kind + ":" + c.Active[kind])
		if next.IsZero() || slices.Contains(settings.HiddenStatusSegments, kind) {
			continue
		}
		if kind == "claude" && !settings.PollClaudeUsage {
			continue
		}
		if time.Now().Before(next) {
			if earliest.IsZero() || next.Before(earliest) {
				earliest = next
			}
			continue
		}
		p, err := h.accountProvider(kind)
		if err != nil || slices.Contains(settings.DisabledAgents, p.ID) {
			continue
		}
		if _, err := h.agentExecutable(p); err != nil {
			continue
		}
		pending.Go(func() { _ = h.refreshUsage(h.ctx, kind, false) })
	}
	pending.Wait()
	return earliest
}

func (h *Harness) refreshUsage(ctx context.Context, kind string, force bool) error {
	var mu *sync.Mutex
	interval := 15 * time.Minute
	switch kind {
	case "codex":
		mu = &h.codexUsageMu
		interval = 5 * time.Minute
	case "antigravity":
		mu = &h.antigravityUsageMu
	case "claude":
		mu = &h.claudeUsageMu
	default:
		return errors.New("Unknown provider")
	}
	mu.Lock()
	defer mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	c, err := h.accountCatalog()
	if err != nil {
		return err
	}
	key := kind + ":" + c.Active[kind]
	if !force {
		if time.Now().Before(h.limits.NextPoll(key)) {
			h.WakeUsage()
			return nil
		}
		if kind == "claude" && !h.currentAppSettings().PollClaudeUsage {
			return nil
		}
	}
	err = h.fetchUsage(ctx, kind, c, key)
	retry := err != nil && !errors.Is(err, usage.ErrClaudeCredentials) && !errors.Is(err, usage.ErrClaudeRateLimited) &&
		!strings.Contains(strings.ToLower(err.Error()), "authentication required")
	h.limits.SchedulePoll(key, interval, retry)
	if ctx.Err() == nil {
		failure := usage.Failure{}
		if err != nil {
			failure = usage.Failure{Message: err.Error(), Code: errorCode(err)}
		}
		if h.limits.SetFailure(key, failure) {
			h.publishProviderUsage(key, false)
		}
	}
	h.WakeUsage()
	return err
}

func (h *Harness) fetchUsage(ctx context.Context, kind string, c accounts.Catalog, key string) error {
	switch kind {
	case "antigravity":
		return h.readAntigravityUsage(ctx, c, key)
	case "codex":
		path, env, cliErr := h.codexUsageCLI(c)
		liveCtx, liveCancel := context.WithTimeout(ctx, codexLiveUsageTimeout)
		raw, found, err := h.pool.ReadLimits(liveCtx, c.Active["codex"])
		liveCancel()
		if !found || (err != nil && ctx.Err() == nil && !strings.Contains(err.Error(), "authentication required")) {
			if cliErr == nil {
				probeCtx, probeCancel := context.WithTimeout(ctx, codexProbeUsageTimeout)
				raw, err = provider.ProbeCodex(probeCtx, path, env)
				probeCancel()
			} else if !found {
				err = cliErr
			}
		}
		if err == nil {
			creditCtx, cancel := context.WithTimeout(ctx, codexResetCreditsTimeout)
			credits := provider.ReadCodexResetCredits(creditCtx, env, raw)
			cancel()
			if h.limits.PutCodex(key, raw, credits) {
				h.publishLimits(key)
			}
		} else {
			if strings.Contains(err.Error(), "authentication required") && h.limits.PutCodex(key, nil, nil) {
				h.publishLimits(key)
			}
			if strings.Contains(strings.ToLower(err.Error()), "chatgpt authentication required") {
				return withErrorCode("usage_no_subscription", err)
			}
			return usageRefreshError("codex", ctx, err)
		}
	case "claude":
		var err error
		dir := os.Getenv("CLAUDE_CONFIG_DIR")
		if c.Active["claude"] != "" {
			dir, _, err = accounts.Path(h.store.Dir, "claude", c.Active["claude"])
			if err != nil {
				return err
			}
		}
		report, err := usage.ClaudeOAuth(ctx, dir)
		if errors.Is(err, usage.ErrClaudeCredentials) {
			return withErrorCode("usage_no_subscription", err)
		}
		if err != nil {
			return usageRefreshError("claude", ctx, err)
		}
		if h.limits.PutReport(key, report) {
			h.publishLimits(key)
		}
	}
	return nil
}

func (h *Harness) usageSnapshot(kind string, c accounts.Catalog) map[string]any {
	key := kind + ":" + c.Active[kind]
	windows, updatedAt, credits, signInRequired := h.limits.Snapshot(key)
	plan, balance := h.limits.Billing(key)
	accountWindows := map[string][]usage.Window{"": h.limits.Get(kind + ":")}
	for _, account := range c.Accounts {
		if account.Provider == kind {
			accountWindows[account.ID] = h.limits.Get(kind + ":" + account.ID)
		}
	}
	result := map[string]any{"accountWindows": accountWindows, "windows": windows, "updatedAt": updatedAt, "plan": plan, "account": c.Active[kind], "accounts": c.Accounts}
	if next := h.limits.NextPoll(key); !next.IsZero() {
		result["nextPollAt"] = next.UnixMilli()
	}
	if signInRequired {
		result["signInRequired"] = true
	}
	if failure := h.limits.Failure(key); failure.Message != "" {
		result["failure"] = failure
	}
	if balance != nil {
		result["credits"] = balance
	}
	if credits != nil {
		result["resetCredits"] = credits
	}
	if kind == "codex" {
		if attempt, err := h.codexResetAttempt(c.Active[kind]); err == nil && attempt.IdempotencyKey != "" {
			result["resetPending"] = true
		}
	}
	return result
}

func (a *API) resourceSnapshot(ctx context.Context) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	owners, err := a.processOwners(ctx)
	if err != nil {
		return nil, err
	}
	return resources.Read(ctx, os.Getpid(), owners)
}

func (a *API) processOwners(ctx context.Context) (map[int]resources.Owner, error) {
	owners := map[int]resources.Owner{}
	if a.hasTerminals() {
		var pid int
		if err := a.terminals.Call(ctx, a.Store.Dir, "process", pty.Request{}, &pid); err != nil {
			return nil, err
		}
		owners[pid] = resources.Owner{Kind: "Daemon"}
		var terminals []pty.Info
		if err := a.terminals.Call(ctx, a.Store.Dir, "list", pty.Request{}, &terminals); err != nil {
			return nil, err
		}
		for _, t := range terminals {
			if !t.Exited && t.PID > 0 {
				owners[t.PID] = resources.Owner{Workspace: t.WorkspaceID, Session: t.ID, Kind: "Terminal", Title: t.Title}
			}
		}
	}
	for pid, id := range a.Harness.pool.Processes() {
		owner := resources.Owner{Session: id, Kind: "Agent"}
		if thread, err := a.Harness.db.ThreadMetadata(id); err == nil {
			owner.Workspace = thread.WorkspaceID
			owner.Title = thread.Title
			owner.Provider = thread.Provider
		}
		owners[pid] = owner
	}
	return owners, nil
}

func (a *API) statusBlame(ctx context.Context, r Request) (any, error) {
	w, err := a.Harness.availableWorkspace(r.WorkspaceID)
	if err != nil {
		return nil, err
	}
	if !filepath.IsLocal(r.Path) {
		return nil, errors.New("Invalid file path")
	}
	line := strconv.Itoa(max(1, r.Offset))
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "git", "-C", w.Path, "blame", "--line-porcelain", "-L", line+","+line, "--", r.Path).Output()
	if err != nil {
		return "", nil
	}
	for _, v := range strings.Split(string(out), "\n") {
		if author, ok := strings.CutPrefix(v, "author "); ok {
			return author, nil
		}
	}
	return "", nil
}

func (a *API) endObserved(ctx context.Context, r Request) (any, error) {
	if r.Action == "Terminal" {
		err := a.terminals.Call(ctx, a.Store.Dir, "end-observed", pty.Request{Spec: pty.Spec{ID: r.ID}, ExpectedPID: r.Offset}, nil)
		return err == nil, err
	}
	h := a.Harness
	h.mu.Lock()
	if h.pool.Processes()[r.Offset] != r.ID || r.ID == "" {
		h.mu.Unlock()
		return false, errors.New("Agent process has changed")
	}
	session := h.pool.Detach(r.ID)
	if cancel := h.active[r.ID]; cancel != nil {
		cancel()
	}
	h.mu.Unlock()
	if session != nil {
		return true, session.Close()
	}
	return false, errors.New("Agent has exited")
}
