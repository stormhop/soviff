package api

import (
	"context"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/github"
	"github.com/stormhop/hunklo/apps/desktop/internal/jira"
	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
	"net/url"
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
			if strings.TrimSpace(r.Account.Token) == "" {
				return nil, errors.New("Enter an API token")
			}
			u, err := url.Parse(strings.TrimRight(r.Account.Site, "/"))
			if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || r.Account.Email == "" {
				return nil, errors.New("Enter an HTTPS Jira site and account email")
			}
			r.Account.Site = u.String()
			client := tracker.Client{URL: r.Account.Site, Email: r.Account.Email, Token: r.Account.Token}
			var identity struct{ AccountID string }
			if err = client.Request(ctx, "GET", "/rest/api/3/myself", nil, &identity); err != nil {
				return nil, err
			}
			if identity.AccountID == "" {
				return nil, errors.New("Jira did not return an authenticated account")
			}
		}
		if r.Action != "connect" && r.Action != "disconnect" {
			return nil, errors.New("Unknown account action")
		}
		_, err := tracker.Keychain(ctx, provider, r.Action, r.Account)
		return err == nil, err
	}
	if route == "hosted/source" {
		_, err := tracker.Keychain(ctx, provider, "status", tracker.Account{})
		if err != nil {
			return "", nil
		}
		return provider, nil
	}
	account, err := tracker.Keychain(ctx, provider, "get", tracker.Account{})
	if err != nil {
		return nil, err
	}
	j := jira.Client{Client: tracker.Client{URL: account.Site, Token: account.Token, Email: account.Email}}
	switch route {
	case "hosted/scope":
		return account.Email + " · " + account.Site, nil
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
			fields["description"] = map[string]any{"type": "doc", "version": 1, "content": []any{map[string]any{"type": "paragraph", "content": []any{map[string]string{"type": "text", "text": r.Text}}}}}
		}
		return j.Create(ctx, fields)
	}
	return nil, errors.New("Unknown task operation")
}
