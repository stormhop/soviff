package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func waitForClaudeSignInLink(ctx context.Context, path string) (string, error) {
	ticker := time.NewTicker(150 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.NewTimer(time.Minute)
	defer deadline.Stop()
	for {
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-deadline.C:
			return "", errors.New("Claude did not provide a sign-in link. Try again.")
		case <-ticker.C:
			data, err := os.ReadFile(path)
			if os.IsNotExist(err) {
				continue
			}
			link := strings.TrimSpace(string(data))
			u, err := url.Parse(link)
			if err == nil && u.Scheme == "https" && u.User == nil && (u.Host == "claude.com" || u.Host == "claude.ai") {
				callback, err := url.Parse(u.Query().Get("redirect_uri"))
				if err == nil && callback.User == nil && callback.Scheme == "http" && (callback.Hostname() == "localhost" || callback.Hostname() == "127.0.0.1") {
					return link, nil
				}
			}
			return "", errors.New("Claude returned an unexpected sign-in link.")
		}
	}
}

func (h *Harness) startManagedLogin(r Request, p Provider, id string, pending *accounts.Account, binary string, args, overrides []string) (accountSignInState, error) {
	var home, stage string
	cleanup := func() {
		if stage != "" {
			_ = os.RemoveAll(stage)
		}
		if pending != nil {
			_ = os.RemoveAll(home)
		}
	}
	if id != "" {
		var err error
		home, _, err = accounts.Path(h.store.Dir, r.Provider, id)
		if err != nil {
			return accountSignInState{}, err
		}
	}
	if r.Provider == "claude" {
		args = append(args, "--claudeai")
	} else if pending == nil && id != "" {
		var err error
		stage, err = os.MkdirTemp(home, ".reauth-")
		if err != nil {
			return accountSignInState{}, err
		}
		config, err := os.ReadFile(filepath.Join(home, "config.toml"))
		if err == nil {
			err = os.WriteFile(filepath.Join(stage, "config.toml"), config, 0600)
		}
		if err != nil && !os.IsNotExist(err) {
			cleanup()
			return accountSignInState{}, err
		}
		overrides = []string{"CODEX_HOME=" + stage}
	}
	finish := func(ctx context.Context) error {
		if id == "" {
			check, err := h.checkCLISignIn(ctx, p, false)
			if err != nil {
				return err
			}
			if !check.OK {
				return errors.New("Sign-in failed. Try again.")
			}
			return nil
		}
		check, err := h.checkAccount(ctx, p, overrides, false)
		if err != nil {
			return err
		}
		if !check.OK || check.Identity == nil || check.Identity.Email == "" {
			return errors.New("Sign-in finished without a verified account email.")
		}
		h.accountsMu.Lock()
		defer h.accountsMu.Unlock()
		if err := ctx.Err(); err != nil {
			return err
		}
		fresh, err := h.accountCatalog()
		if err != nil {
			return err
		}
		if r.Provider == "claude" {
			for i := range fresh.Accounts {
				saved := &fresh.Accounts[i]
				if saved.Provider != "claude" || saved.Email != "" {
					continue
				}
				dir, _, err := accounts.Path(h.store.Dir, "claude", saved.ID)
				if err == nil {
					if old := claudeFolderIdentity(dir); old != nil {
						saved.Email, saved.Organization, saved.OrganizationID = old.Email, old.Organization, old.OrganizationID
					}
				}
			}
			if signed := claudeFolderIdentity(home); signed != nil && strings.EqualFold(signed.Email, check.Identity.Email) {
				check.Identity = signed
			}
		}
		if err := updateManagedLogin(&fresh, r.Provider, id, pending, check.Identity); err != nil {
			return err
		}
		if stage != "" {
			auth := filepath.Join(home, "auth.json")
			oldAuth := filepath.Join(stage, "previous-auth.json")
			linkErr := os.Link(auth, oldAuth)
			if linkErr != nil && !os.IsNotExist(linkErr) {
				return errors.New("Could not preserve the current Codex sign-in.")
			}
			if err := os.Rename(filepath.Join(stage, "auth.json"), auth); err != nil {
				return errors.New("Could not import the new Codex sign-in.")
			}
			if err := h.saveAccountCatalog(fresh); err != nil {
				if linkErr == nil {
					return errors.Join(err, os.Rename(oldAuth, auth))
				}
				return errors.Join(err, os.Remove(auth))
			}
			_ = os.RemoveAll(stage)
		} else if err := h.saveAccountCatalog(fresh); err != nil {
			return err
		}
		if pending != nil && r.Provider == "codex" {
			h.pool.ReleaseOffAccount(r.Provider, id)
			h.retriggerAccountRetries(r.Provider)
		}
		return nil
	}
	env := append(h.providerCLIEnvironment(p, binary), overrides...)
	return h.launchAccountSignIn(r.Provider, id, binary, args, env, r.CopyLink, finish, cleanup)
}

func updateManagedLogin(c *accounts.Catalog, kind, id string, pending *accounts.Account, identity *provider.AccountIdentity) error {
	index := slices.IndexFunc(c.Accounts, func(a accounts.Account) bool { return a.ID == id && a.Provider == kind })
	if pending == nil && index < 0 {
		return errors.New("Unknown account")
	}
	same := func(a accounts.Account) bool {
		return strings.EqualFold(strings.TrimSpace(a.Email), strings.TrimSpace(identity.Email)) &&
			strings.TrimSpace(a.OrganizationID) == strings.TrimSpace(identity.OrganizationID)
	}
	if kind == "claude" && (index < 0 || !same(c.Accounts[index])) {
		for _, other := range c.Accounts {
			if other.Provider == kind && other.ID != id && same(other) {
				if pending == nil {
					return errors.New("Another Claude account already uses this login. Sign in again with the original account.")
				}
				return errors.New("This Claude account is already added.")
			}
		}
	}
	if pending != nil {
		c.Accounts = append(c.Accounts, *pending)
		index = len(c.Accounts) - 1
		if kind == "codex" {
			c.Active[kind] = id
		}
	}
	a := &c.Accounts[index]
	if pending != nil || a.Name == a.Email {
		a.Name = identity.Email
	}
	a.Email, a.Organization, a.OrganizationID = identity.Email, identity.Organization, identity.OrganizationID
	return nil
}

func claudeFolderIdentity(dir string) *provider.AccountIdentity {
	for _, name := range []string{".config.json", ".claude.json"} {
		file, err := os.Open(filepath.Join(dir, name))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil
		}
		var state struct {
			OAuthAccount struct {
				Email   string `json:"emailAddress"`
				OrgID   string `json:"organizationUuid"`
				OrgName string `json:"organizationName"`
			} `json:"oauthAccount"`
		}
		err = json.NewDecoder(io.LimitReader(file, 16<<20)).Decode(&state)
		file.Close()
		if err != nil || state.OAuthAccount.Email == "" {
			return nil
		}
		return &provider.AccountIdentity{Email: state.OAuthAccount.Email, Organization: state.OAuthAccount.OrgName, OrganizationID: state.OAuthAccount.OrgID}
	}
	return nil
}
