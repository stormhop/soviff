package api

import (
	"context"
	"errors"
	"io"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"slices"
	"strings"
	"syscall"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/kballard/go-shellquote"
	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
)

const antigravityLoginCallback = "https://antigravity.google/oauth-callback"

type accountSignInState struct {
	ID        string `json:"id"`
	AccountID string `json:"accountId"`
	Phase     string `json:"phase"`
	URL       string `json:"url,omitempty"`
	Answered  bool   `json:"answered,omitempty"`
}

type accountSignIn struct {
	accountSignInState
	cancel context.CancelFunc
	input  io.WriteCloser
	done   chan struct{}
}

func (h *Harness) addAccount(c *accounts.Catalog, kind, name string) (accounts.Account, error) {
	account, err := c.Add(h.store.Dir, kind, name, h.appSettingsLocked().ShareCodexHistory)
	if err != nil {
		return accounts.Account{}, err
	}
	if err = h.saveAccountCatalog(*c); err != nil {
		path, _, _ := accounts.Path(h.store.Dir, account.Provider, account.ID)
		return accounts.Account{}, errors.Join(err, os.RemoveAll(path))
	}
	return account, nil
}

func (h *Harness) accountProvider(kind string) (Provider, error) {
	if kind == "antigravity" {
		if p, ok := h.antigravityProvider(); ok {
			return p, nil
		}
		return Provider{}, errors.New("Antigravity is unavailable")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	var fallback Provider
	for _, p := range h.providers {
		if p.Kind == kind {
			if p.ID == kind {
				return p, nil
			}
			if fallback.ID == "" {
				fallback = p
			}
		}
	}
	if fallback.ID != "" {
		return fallback, nil
	}
	return Provider{}, errors.New("Provider CLI is unavailable")
}

func (h *Harness) accountConnection(ctx context.Context, r Request) (any, error) {
	p, err := h.accountProvider(r.Provider)
	if err != nil {
		return nil, err
	}
	if r.Action == "check" || r.Action == "read-system-identity" {
		select {
		case accountCheckSlots <- struct{}{}:
			defer func() { <-accountCheckSlots }()
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		c, err := h.accountCatalog()
		if err != nil {
			return nil, err
		}
		overrides, err := h.accountOverrides(c, r.Provider, r.ID)
		if err != nil {
			return nil, err
		}
		return h.checkAccount(ctx, p, overrides, r.Action == "read-system-identity" && r.ID == "")
	}
	h.accountsMu.Lock()
	defer h.accountsMu.Unlock()
	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	id := r.ID

	if r.Provider == "antigravity" {
		p.LoginArgs = []string{"acp", "--login"}
	}
	binary, args, err := h.loginCommand(p)
	if err != nil {
		return nil, err
	}
	if r.Action != "login-command" {
		if current := h.accountSignIns[r.Provider]; current != nil && current.Phase == "waiting" {
			return nil, errors.New("Sign-in is already in progress for this provider")
		}
		if r.Action == "add-and-sign-in" {
			account, err := h.addAccount(&c, r.Provider, r.Name)
			if err != nil {
				return nil, err
			}
			id = account.ID
		}
	}
	overrides, err := h.accountOverrides(c, r.Provider, id)
	if err != nil {
		return nil, err
	}
	if r.Action == "login-command" {
		return shellquote.Join(append(append(append([]string{"env"}, overrides...), binary), args...)...), nil
	}
	env := append(h.providerCLIEnvironment(p, binary), overrides...)
	return h.startAccountSignIn(r.Provider, id, binary, args, env)
}

func (h *Harness) accountOverrides(c accounts.Catalog, kind, id string) ([]string, error) {
	if id != "" && !slices.ContainsFunc(c.Accounts, func(a accounts.Account) bool {
		return a.Provider == kind && a.ID == id
	}) {
		return nil, errors.New("Unknown account")
	}
	c.Active[kind] = id
	overrides, _, err := c.Environment(h.store.Dir, kind, nil)
	return overrides, err
}

func (h *Harness) checkAccount(ctx context.Context, p Provider, overrides []string, readKeychain bool) (ProviderCheck, error) {
	if p.Kind == "acp" {
		check, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		result, err := h.inspectACP(check, p, "", nil, false, overrides)
		if err == nil && result.OK {
			result.Identity = h.antigravityIdentity(ctx, p, overrides, readKeychain)
		}
		return result, err
	}
	env := make(map[string]string, len(p.Env)+len(overrides))
	maps.Copy(env, p.Env)
	for _, override := range overrides {
		key, value, _ := strings.Cut(override, "=")
		env[key] = value
	}
	p.Env = env
	return h.checkCLISignIn(ctx, p, true)
}

func (h *Harness) startAccountSignIn(kind, accountID, binary string, args, env []string) (accountSignInState, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return accountSignInState{}, errors.New("Agent harness is unavailable")
	}
	ctx, cancel := context.WithTimeout(h.ctx, 5*time.Minute)
	flow := &accountSignIn{
		accountSignInState: accountSignInState{ID: uuid.NewString(), AccountID: accountID, Phase: "waiting"},
		cancel:             cancel,
		done:               make(chan struct{}),
	}
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir = h.store.Dir
	cmd.Env = env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = time.Second
	var err error
	flow.input, err = cmd.StdinPipe()
	if err != nil {
		cancel()
		return accountSignInState{}, err
	}
	output := &accountSignInOutput{kind: kind, publish: func(link string) {
		h.accountsMu.Lock()
		defer h.accountsMu.Unlock()
		if flow.URL == "" {
			flow.URL = link
		}
	}}
	cmd.Stdout, cmd.Stderr = output, output
	if err := cmd.Start(); err != nil {
		cancel()
		flow.Phase = "failed"
		return flow.accountSignInState, nil
	}
	if h.accountSignIns == nil {
		h.accountSignIns = make(map[string]*accountSignIn)
	}
	h.accountSignIns[kind] = flow
	h.wg.Add(1)
	go func() {
		defer h.wg.Done()
		defer cancel()
		err := cmd.Wait()
		h.accountsMu.Lock()
		defer h.accountsMu.Unlock()
		switch {
		case ctx.Err() == context.Canceled:
			flow.Phase = "cancelled"
		case ctx.Err() == context.DeadlineExceeded:
			flow.Phase = "expired"
		case err != nil:
			flow.Phase = "failed"
		default:
			flow.Phase = "signed-in"
		}
		flow.URL = ""
		close(flow.done)
	}()
	return flow.accountSignInState, nil
}

func (h *Harness) accountSignInAction(r Request) (accountSignInState, error) {
	h.accountsMu.Lock()
	flow := h.accountSignIns[r.Provider]
	if flow == nil || flow.ID != r.ID {
		h.accountsMu.Unlock()
		return accountSignInState{}, errors.New("Sign-in session is no longer available")
	}
	state := flow.accountSignInState
	if state.Phase != "waiting" || r.Action == "sign-in-status" {
		h.accountsMu.Unlock()
		return state, nil
	}
	if r.Action == "sign-in-cancel" {
		flow.cancel()
		h.accountsMu.Unlock()
		<-flow.done
		h.accountsMu.Lock()
		defer h.accountsMu.Unlock()
		return flow.accountSignInState, nil
	}
	answer := strings.TrimSpace(r.Text)
	if r.Provider == "codex" || state.Answered || state.URL == "" || !validSignInAnswer(r.Provider, answer) {
		h.accountsMu.Unlock()
		return state, errors.New("Enter the code shown by the provider sign-in page")
	}
	flow.Answered = true
	state = flow.accountSignInState
	h.accountsMu.Unlock()
	if _, err := io.WriteString(flow.input, answer+"\n"); err != nil {
		return state, errors.New("Could not send the sign-in code. Start sign-in again")
	}
	return state, nil
}

type accountSignInOutput struct {
	kind    string
	publish func(string)
	pending []byte
}

func (w *accountSignInOutput) Write(data []byte) (int, error) {
	for _, b := range data {
		if b == '\n' || b == '\r' {
			for _, word := range strings.Fields(string(w.pending)) {
				if link := strings.Trim(word, "<>()"); validSignInURL(w.kind, link) {
					w.publish(link)
				}
			}
			w.pending = w.pending[:0]
		} else if len(w.pending) < 16<<10 {
			w.pending = append(w.pending, b)
		}
	}
	return len(data), nil
}

func validSignInURL(kind, link string) bool {
	u, err := url.Parse(link)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" {
		return false
	}
	switch kind {
	case "codex":
		return u.Host == "auth.openai.com" && u.Path == "/oauth/authorize"
	case "claude":
		return (u.Host == "claude.ai" || u.Host == "console.anthropic.com" || u.Host == "platform.claude.com") && u.Path == "/oauth/authorize"
	case "antigravity":
		if u.Host != "accounts.google.com" || u.Path != "/o/oauth2/auth" && u.Path != "/o/oauth2/v2/auth" {
			return false
		}
		q := u.Query()
		return len(q["redirect_uri"]) == 1 && q.Get("redirect_uri") == antigravityLoginCallback &&
			len(q["response_type"]) == 1 && q.Get("response_type") == "code" && len(q["state"]) == 1 && q.Get("state") != ""
	}
	return false
}

func validSignInAnswer(kind, answer string) bool {
	if answer == "" || len(answer) > 2048 || strings.ContainsFunc(answer, func(r rune) bool {
		return unicode.IsControl(r) || unicode.IsSpace(r)
	}) {
		return false
	}
	if strings.Contains(answer, "://") {
		u, err := url.Parse(answer)
		return kind == "antigravity" && err == nil && u.User == nil && u.Fragment == "" &&
			u.Scheme+"://"+u.Host+u.Path == antigravityLoginCallback && u.Query().Get("code") != ""
	}
	return true
}
