package api

import (
	"context"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/github"
	"github.com/stormhop/hunklo/apps/desktop/internal/jira"
	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
	"strings"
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
		if r.Action == "connect" {
			authType := strings.TrimSpace(r.Account.AuthType)
			if authType != "server" {
				authType = "cloud"
			}
			viewer, siteURL, gatewayURL, err := jira.VerifyCredentials(ctx, integrationHTTPClient, r.Account.Site, r.Account.Email, r.Account.Token, authType)
			if err != nil {
				return nil, err
			}
			store, _ := tracker.LoadJiraStore(ctx)
			store.Upsert(tracker.JiraAccount{
				ID:          jira.SiteID(siteURL, strings.TrimSpace(r.Account.Email), authType),
				SiteURL:     siteURL,
				Email:       strings.TrimSpace(r.Account.Email),
				Token:       strings.TrimSpace(r.Account.Token),
				DisplayName: jira.SiteDisplayName(siteURL),
				AccountID:   viewer.AccountID,
				AuthType:    authType,
				APIBaseURL:  gatewayURL,
			})
			err = tracker.SaveJiraStore(ctx, store)
			return err == nil, err
		}
		if r.Action == "disconnect" {
			store, _ := tracker.LoadJiraStore(ctx)
			store.Remove(strings.TrimSpace(r.Account.SiteID))
			err := tracker.SaveJiraStore(ctx, store)
			return err == nil, err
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
