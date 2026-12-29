package api

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"

	"github.com/google/uuid"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const cliAccount = "cli"
const hostedService = "dev.soviff.app.hosted"

var hostedMu sync.RWMutex

type hostedAccounts struct {
	Accounts []tracker.HostedAccount
	selected map[string]string
}

func loadHosted(ctx context.Context) (hostedAccounts, error) {
	s := hostedAccounts{}
	if !tracker.DefaultSecretStore.Has(ctx, hostedService, "Soviff") {
		return s, nil
	}
	raw, err := tracker.DefaultSecretStore.Load(ctx, hostedService, "Soviff")
	if err != nil {
		return s, err
	}
	if json.Unmarshal([]byte(raw), &s) != nil {
		return s, errors.New("Invalid account store")
	}
	return s, nil
}

func (s hostedAccounts) save(ctx context.Context) error {
	if len(s.Accounts) == 0 {
		if !tracker.DefaultSecretStore.Has(ctx, hostedService, "Soviff") {
			return nil
		}
		return tracker.DefaultSecretStore.Delete(ctx, hostedService, "Soviff")
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return err
	}
	return tracker.DefaultSecretStore.Save(ctx, hostedService, "Soviff", string(raw))
}

func (s hostedAccounts) current(provider string) tracker.HostedAccount {
	for _, a := range s.Accounts {
		if a.Provider == provider && s.selected[provider] == a.ID {
			a.HTTP = integrationHTTPClient
			return a
		}
	}
	return tracker.HostedAccount{}
}

func (s hostedAccounts) connected(provider string) bool {
	return s.selected[provider] == cliAccount || s.current(provider).ID != ""
}

func (s hostedAccounts) forSpace(space model.Space) hostedAccounts {
	s.selected = space.Accounts
	return s
}

func (a *API) accountsForProject(s hostedAccounts, p model.Project) (hostedAccounts, error) {
	settings, err := a.GetSettings()
	if err != nil {
		return s, err
	}
	return s.forSpace(settings.Space(p.SpaceID)), nil
}

func (a *API) accountsForRequest(s hostedAccounts, provider string, r Request) (hostedAccounts, error) {
	spaceID := r.SpaceID
	if r.ProjectID != "" {
		if a.Harness == nil {
			return s, errors.New("Workspace store unavailable")
		}
		project, err := a.Harness.DB().Project(r.ProjectID)
		if err != nil {
			return s, err
		}
		if spaceID != "" && project.SpaceID != spaceID {
			return s, errors.New("Project does not belong to the selected space")
		}
		spaceID = project.SpaceID
	}
	settings, err := a.GetSettings()
	if err != nil {
		return s, err
	}
	space := settings.Space(spaceID)
	if space.ID == "" {
		return s, errors.New("Select a space")
	}
	s = s.forSpace(space)
	if !s.connected(provider) {
		return s, notConnected(provider)
	}
	if s.current(provider).ID != r.Account.SiteID {
		return s, errors.New("The account of this space has changed")
	}
	return s, nil
}

func notConnected(provider string) error {
	return withErrorCode("not_connected", errors.New(provider+" is not connected to this space"))
}

func (s hostedAccounts) summary(id string) any {
	rows := []map[string]string{}
	for _, a := range s.Accounts {
		rows = append(rows, map[string]string{"id": a.ID, "provider": a.Provider, "login": a.Login, "host": a.Host})
	}
	return map[string]any{"accounts": rows, "id": id, "gitLabCLIHost": gitlab.CLIHost()}
}
func (a *API) hostedAccountsRoute(ctx context.Context, r Request) (any, error) {
	var next tracker.HostedAccount
	if r.Action != "" && r.Provider != "GitHub" && r.Provider != "GitLab" {
		return nil, errors.New("Unknown provider")
	}
	if r.Action == "connect" {
		host, err := tracker.HostedHost(r.Account.Site)
		if err != nil {
			return nil, err
		}
		next = tracker.HostedAccount{Provider: r.Provider, Host: host, Token: strings.TrimSpace(r.Account.Token), ID: uuid.NewString(), HTTP: integrationHTTPClient}
		if next.Token == "" {
			return nil, errors.New("Enter a token")
		}
		raw, err := next.Request(ctx, "GET", "user", nil, "", false)
		if err != nil {
			return nil, err
		}
		var user struct{ Login, Username string }
		if err = json.Unmarshal(raw, &user); err != nil {
			return nil, err
		}
		next.Login = user.Login
		if r.Provider == "GitLab" {
			next.Login = user.Username
		}
		if next.Login == "" || strings.Contains(next.Login, next.Token) {
			return nil, errors.New("Provider returned no user")
		}
	}
	if r.Action == "" {
		hostedMu.RLock()
		defer hostedMu.RUnlock()
	} else {
		hostedMu.Lock()
		defer hostedMu.Unlock()
	}
	s, err := loadHosted(ctx)
	if err != nil {
		return nil, err
	}
	switch r.Action {
	case "":
		return s.summary(""), nil
	case "connect":
		at := slices.IndexFunc(s.Accounts, func(old tracker.HostedAccount) bool {
			return next.Provider == old.Provider && next.Host == old.Host && strings.EqualFold(old.Login, next.Login)
		})
		if r.ID != "" && (at < 0 || s.Accounts[at].ID != r.ID) {
			return nil, errors.New("This token belongs to another account")
		}
		if at < 0 {
			s.Accounts = append(s.Accounts, next)
		} else {
			next.ID = s.Accounts[at].ID
			s.Accounts[at] = next
		}
	case "remove":
		at := slices.IndexFunc(s.Accounts, func(acc tracker.HostedAccount) bool { return acc.Provider == r.Provider && acc.ID == r.ID })
		if at >= 0 {
			s.Accounts = slices.Delete(s.Accounts, at, at+1)
			if err := s.save(ctx); err != nil {
				return nil, err
			}
		}
		settings, err := a.GetSettings()
		if err != nil {
			return nil, err
		}
		if at < 0 && !slices.ContainsFunc(settings.Spaces, func(space model.Space) bool { return usesAccount(space, r.Provider, r.ID) }) {
			return nil, errors.New("Account not found")
		}
		if err := a.detachAccount(r.Provider, r.ID); err != nil {
			return nil, err
		}
		return s.summary(""), nil
	default:
		return nil, errors.New("Invalid account action")
	}
	if err := s.save(ctx); err != nil {
		return nil, err
	}
	return s.summary(next.ID), nil
}
func (s hostedAccounts) remote(host string) string {
	for _, p := range []string{"GitHub", "GitLab"} {
		if !s.connected(p) {
			continue
		}
		target := s.current(p).Host
		if target == "" {
			target = "github.com"
			if p == "GitLab" {
				target = gitlab.CLIHost()
			}
		}
		if host != "" && host == target {
			return p
		}
	}
	return ""
}
