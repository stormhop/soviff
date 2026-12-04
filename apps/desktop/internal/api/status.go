package api

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/kballard/go-shellquote"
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
			return a.accountsRoute(r)
		}
	case "usage/read":
		if r.Provider == "antigravity" || r.Provider == "codex" || r.Provider == "claude" {
			return a.readUsage(ctx, r)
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
func (a *API) accountsRoute(r Request) (any, error) {
	h := a.Harness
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
	case "login-command":
		if i < 0 {
			return nil, errors.New("Unknown account")
		}
		binary := r.Provider
		args := []string{"login"}
		if r.Provider == "claude" {
			args = []string{"/login"}
		}
		if r.Provider == "antigravity" {
			p, ok := h.antigravityProvider()
			if !ok {
				return nil, errors.New("Antigravity is unavailable")
			}
			binary = p.Binary
			args = []string{"acp", "--login"}
		} else if p, err := h.savedProvider(r.Provider); err == nil {
			binary = p.Binary
		}
		bin, err := executable(binary)
		if err != nil {
			return nil, err
		}
		c.Active[r.Provider] = r.ID
		env, _, err := c.Environment(h.store.Dir, r.Provider, nil)
		if err != nil {
			return nil, err
		}
		return shellquote.Join(append(append(append([]string{"env"}, env...), bin), args...)...), nil
	case "add":
		_, err = c.Add(h.store.Dir, r.Provider, r.Name, h.appSettingsLocked().ShareCodexHistory)
	case "select":
		if r.ID != "" && i < 0 {
			return nil, errors.New("Unknown account")
		}
		c.Active[r.Provider] = r.ID
	case "rename":
		if i < 0 || strings.TrimSpace(r.Name) == "" {
			return nil, errors.New("Invalid account name")
		}
		c.Accounts[i].Name = strings.TrimSpace(r.Name)
	case "remove":
		if i < 0 {
			return nil, errors.New("Unknown account")
		}
		c.Accounts = slices.Delete(c.Accounts, i, i+1)
		if c.Active[r.Provider] == r.ID {
			delete(c.Active, r.Provider)
		}
	default:
		return nil, errors.New("Unknown account action")
	}
	if err != nil {
		return nil, err
	}
	data, err := json.Marshal(c)
	if err == nil {
		err = h.db.SetAppSettings("providerAccounts", string(data))
	}
	return c, err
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
		path, err := executable(p.Binary)
		if err != nil {
			return nil, err
		}
		ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, path, "usage", "--json")
		cmd.Env, _, err = c.Environment(h.store.Dir, "antigravity", providerCLIEnvironment(p))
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
			configured := Provider{Kind: "codex", Binary: "codex"}
			h.mu.Lock()
			for _, p := range h.providers {
				if p.ID == "codex" {
					configured = p
				}
			}
			h.mu.Unlock()
			if path, e := executable(configured.Binary); e == nil {
				env, _, e := c.Environment(h.store.Dir, "codex", providerCLIEnvironment(configured))
				if e != nil {
					return nil, e
				}
				raw, err = provider.ProbeCodex(ctx, path, env)
			} else {
				err = e
			}
		}
		if err == nil {
			h.cacheLimits(key, usage.ParseCodex(raw))
		} else {
			if strings.Contains(err.Error(), "authentication required") && h.limits.Put(key, nil) {
				h.publishLimits(key)
			}
			return nil, err
		}
	}
	if r.Provider == "claude" && refresh && h.appSettingsLocked().PollClaudeUsage {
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
	windows, updatedAt := h.limits.Snapshot(key)
	plan := ""
	if len(windows) > 0 {
		plan = windows[0].Plan
	}
	return map[string]any{"windows": windows, "updatedAt": updatedAt, "plan": plan, "account": c.Active[r.Provider], "accounts": c.Accounts}, nil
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
				owners[t.PID] = resources.Owner{Workspace: t.WorkspaceID, Session: t.ID, Kind: "Terminal"}
			}
		}
	}
	for pid, id := range a.Harness.pool.Processes() {
		owner := resources.Owner{Session: id, Kind: "Agent"}
		if snap, err := a.Harness.db.GetThread(id); err == nil {
			owner.Workspace = snap.Thread.WorkspaceID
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
