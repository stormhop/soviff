package api

import (
	"context"
	"errors"
	"io"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/kballard/go-shellquote"
	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
)

const antigravityLoginCallback = "https://antigravity.google/oauth-callback"

type accountSignInState struct {
	ID        string `json:"id"`
	AccountID string `json:"accountId"`
	Phase     string `json:"phase"`
	URL       string `json:"url,omitempty"`
	Error     string `json:"error,omitempty"`
	CopyLink  bool   `json:"copyLink,omitempty"`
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

func (h *Harness) accountConnection(ctx context.Context, r Request, onAccountSelected func(string, string)) (any, error) {
	p, err := h.accountProvider(r.Provider)
	if err != nil {
		return nil, err
	}
	if r.Agent.Provider != "" {
		configured, err := h.savedProvider(r.Agent.Provider)
		if err != nil || configured.Kind != p.Kind || (r.Provider == "antigravity" && !isAntigravity(configured)) {
			return nil, errors.New("Choose a saved provider of the same kind")
		}
		p = configured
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
	if r.Action == "sign-in-active" {
		id = c.Active[r.Provider]
		if r.Provider == "antigravity" {
			id = ""
			if r.ThreadID != "" {
				id, err = h.db.CurrentChatAccount(r.ThreadID, p.ID, r.Provider, "")
				if err != nil {
					return nil, err
				}
				if id == antigravityChatHome {
					id = ""
				}
			}
		}
	}

	if r.Provider == "antigravity" {
		p.LoginArgs = []string{"acp", "--login"}
	}
	binary, args, err := h.loginCommand(p)
	if err != nil {
		return nil, err
	}
	managed := r.Provider == "codex" || r.Provider == "claude"
	if r.CopyLink && r.Provider != "claude" {
		return nil, errors.New("Copy-link sign-in requires Claude")
	}
	var pending *accounts.Account
	if r.Action != "login-command" {
		if current := h.accountSignIns[r.Provider]; current != nil && current.Phase == "waiting" {
			return nil, errors.New("Sign-in is already in progress for this provider")
		}
		if r.Action == "add-and-sign-in" {
			if managed {
				account, err := c.Add(h.store.Dir, r.Provider, p.Name, h.appSettingsLocked().ShareCodexHistory)
				if err != nil {
					return nil, err
				}
				pending = &account
				id = account.ID
			} else if r.Provider == "antigravity" {
				name := strings.TrimSpace(r.Name)
				if name == "" {
					name = "Google account"
				}
				account, err := c.Add(h.store.Dir, r.Provider, name, h.appSettingsLocked().ShareCodexHistory)
				if err != nil {
					return nil, err
				}
				pending = &account
				id = account.ID
			} else {
				account, err := h.addAccount(&c, r.Provider, r.Name)
				if err != nil {
					return nil, err
				}
				id = account.ID
			}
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
	if !managed {
		if r.Provider == "antigravity" {
			return h.startAntigravityAccountSignIn(id, binary, args, env, pending, onAccountSelected)
		}
		return h.startAccountSignIn(r.Provider, id, binary, args, env)
	}
	return h.startManagedLogin(r, p, id, pending, binary, args, overrides)
}

func (h *Harness) startAntigravityAccountSignIn(accountID, binary string, args, env []string, pending *accounts.Account, onSelected func(string, string)) (accountSignInState, error) {
	env = slices.DeleteFunc(env, func(entry string) bool {
		key, _, _ := strings.Cut(entry, "=")
		return key == "GEMINI_API_KEY" || key == "AGY_ADC_AUTH" || key == "GOOGLE_APPLICATION_CREDENTIALS"
	})
	cleanup := func() {
		if pending == nil {
			return
		}
		path, _, err := accounts.Path(h.store.Dir, "antigravity", pending.ID)
		if err == nil {
			_ = os.RemoveAll(path)
		}
	}
	store := h.antigravityNativeCredentialStore()
	systemLogin := pending == nil && accountID == ""
	var nativeBefore antigravityNativeCredential
	canRestoreNative := false
	var err error
	if systemLogin {
		nativeBefore, err = store.Read(h.ctx)
		var invalid invalidAntigravityLoginError
		if err != nil && !errors.As(err, &invalid) {
			return accountSignInState{}, err
		}
		canRestoreNative = err == nil
	}
	finish := func(ctx context.Context) error {
		var credential []byte
		var nativeAfter antigravityNativeCredential
		if !systemLogin {
			sourceID := accountID
			if pending != nil {
				sourceID = pending.ID
			}
			path, _, err := accounts.Path(h.store.Dir, "antigravity", sourceID)
			if err != nil {
				return err
			}
			credentialPath := filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token")
			credential, err = os.ReadFile(credentialPath)
			if err != nil {
				return errors.New("The Google sign-in finished without a saved Antigravity account")
			}
		} else {
			nativeAfter, err = store.Read(ctx)
			if err != nil {
				return err
			}
			credential = nativeAfter.Contents
		}
		grant := readAntigravityGrant(credential)
		identity, err := grant.googleIdentity(ctx, h.antigravityUserInfoTransport)
		if err != nil {
			if !systemLogin || !grant.usable() || errors.Is(err, errAntigravityLoginRejected) || ctx.Err() != nil {
				return err
			}
			identity = &provider.AccountIdentity{Method: "google"}
		}
		h.accountsMu.Lock()
		defer h.accountsMu.Unlock()
		catalog, err := h.accountCatalog()
		if err != nil {
			return err
		}
		previousActive := catalog.Active["antigravity"]
		wasActive := accountID != "" && previousActive == accountID
		selectedID := ""
		var backupAccount accounts.Account
		backupAdded := false
		obsoleteAccountID := ""
		var duplicatePath string
		var duplicateBefore []byte
		for i := range catalog.Accounts {
			account := &catalog.Accounts[i]
			if account.Provider != "antigravity" || accountID != "" && account.ID == accountID || pending != nil && account.ID == pending.ID {
				continue
			}
			path, _, pathErr := accounts.Path(h.store.Dir, "antigravity", account.ID)
			if pathErr != nil {
				continue
			}
			credentialPath := filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token")
			previous, readErr := os.ReadFile(credentialPath)
			if readErr != nil || !matchesSavedAntigravityLogin(*account, previous, credential, identity) {
				continue
			}
			if err := atomicWritePrivateFile(credentialPath, credential); err != nil {
				return errors.New("The saved Antigravity account could not be refreshed")
			}
			if identity.Subject != "" {
				account.Email = identity.Email
				account.Subject = identity.Subject
			}
			selectedID = account.ID
			if pending == nil && accountID != "" && account.ID != accountID {
				obsoleteAccountID = accountID
			}
			duplicatePath = credentialPath
			duplicateBefore = previous
			break
		}
		if selectedID == "" && pending != nil {
			pending.Email = identity.Email
			pending.Subject = identity.Subject
			if identity.Email != "" && (pending.Name == "" || pending.Name == "Google account") {
				pending.Name = identity.Email
			}
			catalog.Accounts = append(catalog.Accounts, *pending)
			selectedID = pending.ID
		}
		if selectedID == "" {
			if !systemLogin {
				selectedID = accountID
				if selectedID != "" {
					for i := range catalog.Accounts {
						if catalog.Accounts[i].Provider == "antigravity" && catalog.Accounts[i].ID == selectedID {
							catalog.Accounts[i].Email = identity.Email
							catalog.Accounts[i].Subject = identity.Subject
							break
						}
					}
				}
			} else {
				backupAccount, backupAdded, err = backupAntigravityCredential(&catalog, h.store.Dir, credential, identity)
				if err != nil {
					return err
				}
				selectedID = backupAccount.ID
			}
		}
		if pending != nil {
			catalog.Active["antigravity"] = selectedID
		} else if systemLogin {
			catalog.Active["antigravity"] = ""
			if catalog.SystemDefault == nil {
				catalog.SystemDefault = map[string]string{}
			}
			catalog.SystemDefault["antigravity"] = selectedID
		} else if wasActive {
			catalog.Active["antigravity"] = selectedID
		}
		if obsoleteAccountID != "" {
			catalog.Accounts = slices.DeleteFunc(catalog.Accounts, func(account accounts.Account) bool {
				return account.Provider == "antigravity" && account.ID == obsoleteAccountID
			})
		}
		var rollbackNative func() error
		if pending != nil || wasActive {
			rollbackNative, err = h.selectAntigravityNativeAccountWithTokenPreference(ctx, &catalog, selectedID, pending != nil)
			if err != nil {
				if duplicatePath != "" {
					_ = atomicWritePrivateFile(duplicatePath, duplicateBefore)
				}
				return err
			}
		}
		if err := h.saveAccountCatalog(catalog); err != nil {
			if rollbackNative != nil {
				_ = rollbackNative()
			}
			if canRestoreNative {
				if restoreErr := restoreNativeAntigravityCredential(ctx, store, nativeBefore, nativeAfter); restoreErr != nil {
					return errors.Join(err, restoreErr)
				}
			}
			if backupAdded {
				path, _, _ := accounts.Path(h.store.Dir, "antigravity", backupAccount.ID)
				_ = os.RemoveAll(path)
			}
			if duplicatePath != "" {
				_ = atomicWritePrivateFile(duplicatePath, duplicateBefore)
			}
			return err
		}
		if pending != nil && selectedID != pending.ID {
			path, _, _ := accounts.Path(h.store.Dir, "antigravity", pending.ID)
			_ = os.RemoveAll(path)
		}
		if obsoleteAccountID != "" {
			path, _, _ := accounts.Path(h.store.Dir, "antigravity", obsoleteAccountID)
			_ = os.RemoveAll(path)
		}
		if selectedID != "" {
			h.accountSignInVersions.Store("antigravity:"+selectedID, uuid.NewString())
		}
		if systemLogin {
			h.accountSignInVersions.Store("antigravity:", uuid.NewString())
		}
		if onSelected != nil && previousActive != catalog.Active["antigravity"] {
			onSelected(previousActive, catalog.Active["antigravity"])
		}
		return nil
	}
	return h.launchAccountSignIn("antigravity", accountID, binary, args, env, false, finish, cleanup)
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
		if isAntigravity(p) {
			identity := h.antigravityIdentity(ctx, p, overrides, readKeychain)
			if identity != nil {
				return ProviderCheck{OK: true, Detail: "Antigravity is signed in.", Identity: identity, Models: []string{}}, nil
			}
			forcedFile := forceAntigravityFileStore()
			for _, override := range overrides {
				key, value, _ := strings.Cut(override, "=")
				if key == "AGY_CLI_FORCE_FILE_TOKEN_STORAGE" {
					forcedFile = strings.EqualFold(value, "true") || value == "1"
				}
			}
			if len(overrides) == 0 && !forcedFile && antigravitySystemKeychainLogin(ctx) {
				return ProviderCheck{OK: true, Detail: "Antigravity is signed in.", Models: []string{}}, nil
			}
			return ProviderCheck{SignInRequired: true, Detail: "Sign in to Antigravity and check the connection again.", Models: []string{}}, nil
		}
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
	return h.launchAccountSignIn(kind, accountID, binary, args, env, false, nil, func() {})
}

func (h *Harness) launchAccountSignIn(kind, accountID, binary string, args, env []string, copyLink bool, finish func(context.Context) error, cleanup func()) (accountSignInState, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		cleanup()
		return accountSignInState{}, errors.New("Agent harness is unavailable")
	}
	timeout := 5 * time.Minute
	if kind == "claude" {
		timeout = 10 * time.Minute
	}
	ctx, cancel := context.WithTimeout(h.ctx, timeout)
	flow := &accountSignIn{
		accountSignInState: accountSignInState{ID: uuid.NewString(), AccountID: accountID, Phase: "waiting", CopyLink: copyLink},
		cancel:             cancel,
		done:               make(chan struct{}),
	}
	var linkFile string
	if copyLink {
		dir, err := os.MkdirTemp("", "hunklo-sign-in-")
		if err != nil {
			cleanup()
			cancel()
			return accountSignInState{}, err
		}
		helper := filepath.Join(dir, "browser")
		linkFile = helper + ".link"
		if err := os.WriteFile(helper, []byte("#!/bin/sh\numask 077\nprintf '%s' \"$1\" > \"$0.tmp\" && mv \"$0.tmp\" \"$0.link\"\n"), 0700); err != nil {
			_ = os.RemoveAll(dir)
			cleanup()
			cancel()
			return accountSignInState{}, err
		}
		defer func() {
			if flow.Phase != "waiting" {
				_ = os.RemoveAll(dir)
			}
		}()
		env = append(env, "BROWSER="+helper)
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
		cleanup()
		if linkFile != "" {
			_ = os.RemoveAll(filepath.Dir(linkFile))
		}
		cancel()
		return accountSignInState{}, err
	}
	output := &accountSignInOutput{kind: kind, publish: func(link string) {
		h.accountsMu.Lock()
		defer h.accountsMu.Unlock()
		if copyLink || flow.Phase != "waiting" {
			return
		}
		if kind == "antigravity" && flow.URL != "" && flow.URL != link {
			flow.Error = "Antigravity started more than one Google sign-in request."
			cancel()
			return
		}
		flow.URL = link
	}}
	cmd.Stdout, cmd.Stderr = output, output
	if err := cmd.Start(); err != nil {
		cleanup()
		cancel()
		flow.Phase = "failed"
		return flow.accountSignInState, nil
	}
	if h.accountSignIns == nil {
		h.accountSignIns = make(map[string]*accountSignIn)
	}
	h.accountSignIns[kind] = flow
	if h.db != nil {
		_ = h.db.TerminalEvent("account.sign-in", map[string]string{"provider": kind})
	}
	if copyLink {
		h.wg.Add(1)
		go func() {
			defer h.wg.Done()
			defer os.RemoveAll(filepath.Dir(linkFile))
			link, err := waitForClaudeSignInLink(ctx, linkFile)
			h.accountsMu.Lock()
			defer h.accountsMu.Unlock()
			if ctx.Err() != nil || flow.Phase != "waiting" {
				return
			}
			if err != nil {
				flow.Error = err.Error()
				cancel()
				return
			}
			flow.URL = link
		}()
	}
	h.wg.Add(1)
	go func() {
		defer h.wg.Done()
		defer cancel()
		err := cmd.Wait()
		if err == nil {
			err = ctx.Err()
		}
		if err == nil && finish != nil {
			err = finish(ctx)
		}
		if err != nil {
			cleanup()
		}
		h.accountsMu.Lock()
		switch {
		case err == nil:
			h.accountSignInVersions.Store(kind+":"+accountID, flow.ID)
			flow.Phase = "signed-in"
		case flow.Error != "":
			flow.Phase = "failed"
		case ctx.Err() == context.Canceled:
			flow.Phase = "cancelled"
		case ctx.Err() == context.DeadlineExceeded:
			flow.Phase = "expired"
		default:
			flow.Phase = "failed"
			var exit *exec.ExitError
			if !errors.As(err, &exit) {
				flow.Error = err.Error()
			}
		}
		flow.URL = ""
		if h.db != nil {
			_ = h.db.TerminalEvent("account.sign-in", map[string]string{"provider": kind, "phase": flow.Phase})
		}
		close(flow.done)
		h.accountsMu.Unlock()
		if err == nil && kind == "antigravity" && !slices.Contains(h.currentAppSettings().HiddenStatusSegments, kind) {
			_ = h.refreshAntigravityUsage(h.ctx, true)
		}
	}()
	return flow.accountSignInState, nil
}

func (h *Harness) accountSignInAction(r Request) (accountSignInState, error) {
	h.accountsMu.Lock()
	flow := h.accountSignIns[r.Provider]
	if r.Action == "pending-sign-in" {
		defer h.accountsMu.Unlock()
		if flow == nil {
			return accountSignInState{Phase: "idle"}, nil
		}
		return flow.accountSignInState, nil
	}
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
	if r.Provider == "codex" || state.CopyLink || state.Answered || state.URL == "" || !validSignInAnswer(r.Provider, answer) {
		h.accountsMu.Unlock()
		return state, errors.New("Enter the code shown by the provider sign-in page")
	}
	flow.Answered = true
	state = flow.accountSignInState
	h.accountsMu.Unlock()
	if _, err := io.WriteString(flow.input, answer+"\n"); err != nil {
		flow.cancel()
		return state, errors.New("Could not send the sign-in code. Start sign-in again")
	}
	_ = flow.input.Close()
	return state, nil
}

type accountSignInOutput struct {
	kind    string
	publish func(string)
	pending []byte
}

func (w *accountSignInOutput) Write(data []byte) (int, error) {
	const maxLine = 16 << 10
	for _, b := range data {
		if b == '\n' || b == '\r' {
			if len(w.pending) <= maxLine {
				if w.kind == "antigravity" {
					link := strings.TrimSpace(string(w.pending))
					if validSignInURL(w.kind, link) {
						w.publish(link)
					}
				} else {
					for _, word := range strings.Fields(string(w.pending)) {
						if link := strings.Trim(word, "<>()"); validSignInURL(w.kind, link) {
							w.publish(link)
						}
					}
				}
			}
			w.pending = w.pending[:0]
		} else if len(w.pending) <= maxLine {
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
		return (u.Host == "claude.com" || u.Host == "claude.ai" || u.Host == "console.anthropic.com" || u.Host == "platform.claude.com") && (u.Path == "/oauth/authorize" || u.Path == "/cai/oauth/authorize")
	case "antigravity":
		if u.Host != "accounts.google.com" || u.Path != "/o/oauth2/auth" && u.Path != "/o/oauth2/v2/auth" {
			return false
		}
		q := u.Query()
		return len(q["redirect_uri"]) == 1 && q.Get("redirect_uri") == antigravityLoginCallback &&
			len(q["response_type"]) == 1 && q.Get("response_type") == "code" && len(q["state"]) == 1 && len(q.Get("state")) > 0 && len(q.Get("state")) <= 512 && !strings.ContainsFunc(q.Get("state"), unicode.IsSpace)
	}
	return false
}

func validSignInAnswer(kind, answer string) bool {
	if answer == "" || len(answer) > 16<<10 || strings.ContainsFunc(answer, func(r rune) bool {
		return unicode.IsControl(r) || unicode.IsSpace(r)
	}) {
		return false
	}
	if u, err := url.Parse(answer); err == nil && u.IsAbs() {
		return kind == "antigravity" && u.User == nil && u.Fragment == "" &&
			u.Scheme+"://"+u.Host+u.Path == antigravityLoginCallback && u.Query().Get("code") != ""
	}
	return true
}
