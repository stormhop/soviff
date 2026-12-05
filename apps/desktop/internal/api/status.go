package api

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
	"github.com/stormhop/hunklo/apps/desktop/internal/pty"
	"github.com/stormhop/hunklo/apps/desktop/internal/resources"
	"github.com/stormhop/hunklo/apps/desktop/internal/usage"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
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
	switch r.Action {
	case "sign-in-status", "sign-in-answer", "sign-in-cancel":
		return h.accountSignInAction(r)
	case "check", "read-system-identity", "login-command", "sign-in", "add-and-sign-in":
		return h.accountConnection(ctx, r)
	}
	h.accountsMu.Lock()
	defer h.accountsMu.Unlock()
	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	i := slices.IndexFunc(c.Accounts, func(v accounts.Account) bool { return v.Provider == r.Provider && v.ID == r.ID })
	switch r.Action {
	case "", "list":
		return c, nil
	case "add":
		_, err = h.addAccount(&c, r.Provider, r.Name)
		return c, err
	case "select":
		if r.ID != "" && i < 0 {
			return nil, errors.New("Unknown account")
		}
		c.Active[r.Provider] = r.ID
		if err := h.saveAccountCatalog(c); err != nil {
			return nil, err
		}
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
	if windows := h.limits.Get(key); len(windows) > 0 {
		if err := h.db.RecordUsageWindows(key, windows, time.Now()); err != nil {
			log.Print(err)
		}
	}
	_ = h.db.TerminalEvent("usage.updated", map[string]string{"scope": "provider", "key": key})
}
func (h *Harness) cacheLimits(key string, windows []usage.Window) {
	if len(windows) > 0 && h.limits.Put(key, windows) {
		h.publishLimits(key)
	}
}
func (a *API) readUsage(ctx context.Context, r Request) (any, error) {
	h := a.Harness
	if r.Provider == "codex" && (r.Action == "refresh" || r.Action == "poll") {
		h.codexUsageMu.Lock()
		defer h.codexUsageMu.Unlock()
	}
	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	key := r.Provider + ":" + c.Active[r.Provider]
	interval := 5 * time.Minute
	if r.Provider == "claude" {
		interval = 15 * time.Minute
	}
	refresh := r.Action == "refresh" || r.Action == "poll" && h.limits.StartPoll(key, interval)
	if refresh && r.Provider == "antigravity" {
		p, ok := h.antigravityProvider()
		if !ok {
			return nil, errors.New("Antigravity is not configured")
		}
		path, err := h.agentExecutable(p)
		if err != nil {
			return nil, err
		}
		ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, path, "usage", "--json")
		cmd.Env, _, err = c.Environment(h.store.Dir, "antigravity", h.providerCLIEnvironment(p, path))
		if err != nil {
			return nil, err
		}
		cmd.WaitDelay = time.Second
		output := limitedBuffer{limit: 512 * 1024}
		diagnostics := limitedBuffer{limit: 64 * 1024}
		cmd.Stdout, cmd.Stderr = &output, &diagnostics
		err = cmd.Run()
		if err != nil {
			if strings.Contains(strings.ToLower(diagnostics.data.String()), "sign in") {
				if h.limits.Put(key, nil) {
					h.publishLimits(key)
				}
				return nil, errors.New("Sign in to Antigravity to read usage")
			}
			return nil, errors.New("Could not read quota with agy usage --json")
		}
		windows, err := usage.ParseAntigravity(output.data.Bytes())
		if err != nil {
			return nil, err
		}
		if h.limits.Put(key, windows) {
			h.publishLimits(key)
		}
	}
	if refresh && r.Provider == "codex" {
		ctx, cancel := context.WithTimeout(ctx, 7*time.Second)
		defer cancel()
		raw, found, err := h.pool.ReadLimits(ctx, c.Active["codex"])
		if !found {
			if path, env, e := h.codexUsageCLI(c); e == nil {
				raw, err = provider.ProbeCodex(ctx, path, env)
			} else {
				err = e
			}
		}
		if err == nil {
			if h.limits.PutCodex(key, raw) {
				h.publishLimits(key)
			}
		} else {
			if strings.Contains(err.Error(), "authentication required") && h.limits.PutCodex(key, nil) {
				h.publishLimits(key)
			}
			return nil, err
		}
	}
	if r.Provider == "claude" && refresh && (r.Action == "refresh" || h.currentAppSettings().PollClaudeUsage) {
		dir := os.Getenv("CLAUDE_CONFIG_DIR")
		if c.Active["claude"] != "" {
			dir, _, err = accounts.Path(h.store.Dir, "claude", c.Active["claude"])
			if err != nil {
				return nil, err
			}
		}
		windows, err := usage.ClaudeOAuth(ctx, dir)
		if err != nil {
			return nil, err
		}
		h.cacheLimits(key, windows)
	}
	if refresh {
		c, err = h.accountCatalog()
		if err != nil {
			return nil, err
		}
		key = r.Provider + ":" + c.Active[r.Provider]
	}
	return h.usageSnapshot(r.Provider, c), nil
}

func (h *Harness) usageSnapshot(kind string, c accounts.Catalog) map[string]any {
	windows, updatedAt, credits := h.limits.Snapshot(kind + ":" + c.Active[kind])
	plan := ""
	if len(windows) > 0 {
		plan = windows[0].Plan
	}
	result := map[string]any{"windows": windows, "updatedAt": updatedAt, "plan": plan, "account": c.Active[kind], "accounts": c.Accounts}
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
		if snap, err := a.Harness.db.GetThread(id); err == nil {
			owner.Workspace = snap.Thread.WorkspaceID
			owner.Title = snap.Thread.Title
			owner.Provider = snap.Thread.Provider
		}
		owners[pid] = owner
	}
	return resources.Read(ctx, os.Getpid(), owners)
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
