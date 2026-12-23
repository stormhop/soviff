package api

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/google/uuid"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const cliAccount = "cli"
const hostedService = "dev.soviff.app.hosted"

var hostedMu sync.RWMutex

type hostedAccounts struct {
	Accounts []tracker.HostedAccount
	Active   map[string]string
}

func loadHosted(ctx context.Context) (hostedAccounts, error) {
	s := hostedAccounts{Active: map[string]string{}}
	if !tracker.DefaultSecretStore.Has(ctx, hostedService, "Soviff") {
		return s, nil
	}
	raw, err := tracker.DefaultSecretStore.Load(ctx, hostedService, "Soviff")
	if err != nil {
		return s, err
	}
	if json.Unmarshal([]byte(raw), &s) != nil || s.Active == nil {
		return s, errors.New("Invalid account store")
	}
	return s, nil
}
func (s hostedAccounts) current(provider string) tracker.HostedAccount {
	for _, a := range s.Accounts {
		if a.Provider == provider && s.Active[provider] == a.ID {
			a.HTTP = integrationHTTPClient
			return a
		}
	}
	return tracker.HostedAccount{}
}
func (s hostedAccounts) forSpace(space model.Space) hostedAccounts {
	active := maps.Clone(s.Active)
	for provider, id := range space.Accounts {
		if id == cliAccount {
			delete(active, provider)
		} else if slices.ContainsFunc(s.Accounts, func(a tracker.HostedAccount) bool { return a.Provider == provider && a.ID == id }) {
			active[provider] = id
		}
	}
	s.Active = active
	return s
}

func (a *API) accountsForProject(s hostedAccounts, p model.Project) (hostedAccounts, error) {
	settings, err := a.GetSettings()
	if err != nil {
		return s, err
	}
	return s.forSpace(settings.Space(p.SpaceID)), nil
}

func (a *API) accountsForRequest(s hostedAccounts, provider, id string) (hostedAccounts, error) {
	if s.current(provider).ID == id {
		return s, nil
	}
	settings, err := a.GetSettings()
	if err != nil {
		return s, err
	}
	for _, space := range settings.Spaces {
		if scoped := s.forSpace(space); scoped.current(provider).ID == id {
			return scoped, nil
		}
	}
	return s, errors.New("Active account has changed")
}

func (s hostedAccounts) summary() any {
	rows := []map[string]string{}
	for _, a := range s.Accounts {
		rows = append(rows, map[string]string{"id": a.ID, "provider": a.Provider, "login": a.Login, "host": a.Host})
	}
	return map[string]any{"accounts": rows, "active": s.Active}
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
		return s.summary(), nil
	case "connect":
		for i, old := range s.Accounts {
			if next.Provider == old.Provider && next.Host == old.Host && strings.EqualFold(old.Login, next.Login) {
				s.Accounts = append(s.Accounts[:i], s.Accounts[i+1:]...)
				break
			}
		}
		s.Accounts = append(s.Accounts, next)
		s.Active[r.Provider] = next.ID
	case "select", "remove":
		if r.ID == "" && r.Action == "select" {
			delete(s.Active, r.Provider)
			break
		}
		found := false
		for i, acc := range s.Accounts {
			if acc.Provider != r.Provider || acc.ID != r.ID {
				continue
			}
			found = true
			if r.Action == "remove" {
				s.Accounts = append(s.Accounts[:i], s.Accounts[i+1:]...)
				if s.Active[r.Provider] == r.ID {
					delete(s.Active, r.Provider)
				}
			} else {
				s.Active[r.Provider] = r.ID
			}
			break
		}
		if !found {
			return nil, errors.New("Account not found")
		}
	default:
		return nil, errors.New("Invalid account action")
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return nil, err
	}
	if len(s.Accounts) == 0 && tracker.DefaultSecretStore.Has(ctx, hostedService, "Soviff") {
		err = tracker.DefaultSecretStore.Delete(ctx, hostedService, "Soviff")
	} else {
		err = tracker.DefaultSecretStore.Save(ctx, hostedService, "Soviff", string(raw))
	}
	if err != nil {
		return nil, err
	}
	if r.Provider == "GitLab" {
		a.gitlabClient = gitlab.Client{}
	} else {
		a.githubClient = github.Client{}
	}
	if a.Harness != nil {
		db := a.Harness.DB()
		projects, e := db.Projects()
		if e != nil {
			return nil, e
		}
		for _, p := range projects {
			rows, e := db.Workspaces(p.ID)
			if e != nil {
				return nil, e
			}
			for _, w := range rows {
				if w.Review != nil && w.Review.Provider == r.Provider {
					if e = db.SetWorkspaceReview(w, nil, ""); e != nil {
						return nil, e
					}
				}
			}
		}
	}
	return s.summary(), nil
}
func (s hostedAccounts) remote(host string) string {
	for _, p := range []string{"GitHub", "GitLab"} {
		target := s.current(p).Host
		if target == "" {
			target = strings.ToLower(p) + ".com"
		}
		if host == target {
			return p
		}
	}
	return ""
}
