package api

import (
	"context"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/jira"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func trackerRoute(ctx context.Context, route string, r Request) (any, error) {
	provider := r.Provider
	if provider == "" {
		provider = r.ProjectID
	}
	if provider != "Jira" {
		return nil, errors.New("Unknown task source")
	}
	store, err := tracker.LoadJiraStore(ctx)
	if err != nil {
		return nil, err
	}
	account := store.Find(r.Account.SiteID)
	if account == nil {
		return nil, notConnected("Jira")
	}
	apiURL := account.SiteURL
	if account.AuthType != "server" && account.APIBaseURL != "" {
		apiURL = account.APIBaseURL
	}
	j := jira.Client{
		Client:    tracker.Client{URL: apiURL, Token: account.Token, Email: account.Email},
		BrowseURL: account.SiteURL,
		AuthType:  account.AuthType,
	}
	switch route {
	case "hosted/tasks":
		var rows []github.Task
		rows, err = j.Tasks(ctx, r.Search, max(1, r.Offset))
		for i := range rows {
			rows[i].ProjectID = provider
		}
		return rows, err
	}
	return nil, errors.New("Unknown task operation")
}
