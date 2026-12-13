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
	if route == "hosted/account" {
		if r.Action == "connect" || r.Action == "disconnect" {
			r.ID = r.Account.SiteID
			result, err := (&API{}).integrationsRoute(ctx, "integrations/jira/"+r.Action, r)
			if err != nil {
				return false, err
			}
			if action, ok := result.(JiraActionResult); ok && !action.OK {
				return false, errors.New(action.Error)
			}
			return true, nil
		}
		return nil, errors.New("Unknown account action")
	}
	if route == "hosted/source" {
		if !tracker.HasJiraStore(ctx) {
			return "", nil
		}
		return provider, nil
	}
	store, err := tracker.LoadJiraStore(ctx)
	if err != nil {
		return nil, err
	}
	account, ok := store.Active()
	if !ok {
		return nil, errors.New("Account is unavailable in Keychain")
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
	case "hosted/scope":
		if account.Email != "" {
			return account.Email + " · " + account.SiteURL, nil
		}
		return account.SiteURL, nil
	case "hosted/tasks":
		var rows []github.Task
		rows, err = j.Tasks(ctx, r.Search, max(1, r.Offset))
		for i := range rows {
			rows[i].ProjectID = provider
		}
		return rows, err
	case "hosted/comments":
		return j.Comments(ctx, r.ID)
	case "hosted/options":
		return j.Options(ctx, r.EntityID, r.ID)
	case "hosted/create-issue":
		fields := r.TrackerFields
		if fields == nil {
			return nil, errors.New("Choose the required issue fields")
		}
		fields["summary"] = r.Title
		if r.Text != "" {
			if account.AuthType == "server" {
				fields["description"] = r.Text
			} else {
				fields["description"] = map[string]any{"type": "doc", "version": 1, "content": []any{map[string]any{"type": "paragraph", "content": []any{map[string]string{"type": "text", "text": r.Text}}}}}
			}
		}
		return j.Create(ctx, fields)
	}
	return nil, errors.New("Unknown task operation")
}
