package api

import (
	"context"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/github"
	"github.com/stormhop/hunklo/apps/desktop/internal/jira"
	"github.com/stormhop/hunklo/apps/desktop/internal/linear"
	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
	"net/url"
	"strings"
)

func trackerRoute(ctx context.Context, route string, r Request) (any, error) {
	provider := r.Provider
	if provider == "" {
		provider = r.ProjectID
	}
	if provider != "Linear" && provider != "Jira" {
		return nil, errors.New("Unknown task source")
	}
	if route == "hosted/account" {
		if r.Action == "connect" {
			if strings.TrimSpace(r.Account.Token) == "" {
				return nil, errors.New("Enter an API token")
			}
			if provider == "Jira" {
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
		}
		if provider == "Linear" && r.Action == "connect" {
			client := linear.Client{Client: tracker.Client{URL: "https://api.linear.app/graphql", Token: r.Account.Token}}
			if _, err := client.Scope(ctx); err != nil {
				return nil, err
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
	l := linear.Client{Client: tracker.Client{URL: "https://api.linear.app/graphql", Token: account.Token}}
	j := jira.Client{Client: tracker.Client{URL: account.Site, Token: account.Token, Email: account.Email}}
	switch route {
	case "hosted/scope":
		if provider == "Linear" {
			return l.Scope(ctx)
		}
		return account.Email + " · " + account.Site, nil
	case "hosted/tasks":
		var rows []github.Task
		if provider == "Linear" {
			rows, err = l.Tasks(ctx, r.Search, max(1, r.Offset))
		} else {
			rows, err = j.Tasks(ctx, r.Search, max(1, r.Offset))
		}
		for i := range rows {
			rows[i].ProjectID = provider
		}
		return rows, err
	case "hosted/comments":
		if provider == "Linear" {
			return l.Comments(ctx, r.ID)
		}
		return j.Comments(ctx, r.ID)
	case "hosted/options":
		if provider == "Linear" {
			return l.Options(ctx)
		}
		return j.Options(ctx, r.EntityID, r.ID)
	case "hosted/create-issue":
		fields := r.TrackerFields
		if fields == nil {
			return nil, errors.New("Choose the required issue fields")
		}
		if provider == "Linear" {
			fields["title"] = r.Title
			fields["description"] = r.Text
			return l.Create(ctx, fields)
		}
		fields["summary"] = r.Title
		if r.Text != "" {
			fields["description"] = map[string]any{"type": "doc", "version": 1, "content": []any{map[string]any{"type": "paragraph", "content": []any{map[string]string{"type": "text", "text": r.Text}}}}}
		}
		return j.Create(ctx, fields)
	}
	return nil, errors.New("Unknown task operation")
}
