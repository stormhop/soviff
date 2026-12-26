package api

import (
	"context"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
)

func (a *API) gitLabImage(ctx context.Context, r Request, host, path string) ([]byte, string, error) {
	hostedMu.RLock()
	all, err := loadHosted(ctx)
	hostedMu.RUnlock()
	if err != nil {
		return nil, "", err
	}
	accounts, err := a.accountsForRequest(all, "GitLab", r)
	if err != nil {
		return nil, "", err
	}
	ctx = tracker.WithHosted(ctx, accounts.current("GitLab"))
	if !strings.EqualFold(host, gitlab.Host(ctx)) {
		return nil, "", errHostedHost
	}
	if r.Name != "" && r.ProjectID != "" {
		repo, err := a.hostedProjectRepository(accounts, "GitLab", r.ProjectID)
		if err != nil || repo != r.Name {
			return nil, "", errHostedHost
		}
	}
	data, kind, err := gitlab.Image(ctx, r.Name, path)
	if err == nil || r.Name != "" {
		return data, kind, err
	}
	if _, known := avatarFailures.LoadOrStore(host, true); !known {
		log.Printf("GitLab avatars on %s: %v", host, err)
	}
	return a.jiraUserAvatar(ctx, r)
}

var avatarFailures sync.Map

func (a *API) jiraUserAvatar(ctx context.Context, r Request) ([]byte, string, error) {
	missing := errors.New("Avatar is unavailable")
	settings, err := a.GetSettings()
	if err != nil {
		return nil, "", err
	}
	site := settings.Space(r.SpaceID).Accounts["Jira"]
	if site == "" || r.Username == "" {
		return nil, "", missing
	}
	clients, err := jiraClientsForSite(ctx, site)
	if err != nil {
		return nil, "", err
	}
	if clients[0].account.AuthType != "server" {
		return nil, "", missing
	}
	var user struct{ AvatarUrls map[string]string }
	if err := clients[0].client.Request(ctx, "GET", "/rest/api/2/user?username="+url.QueryEscape(r.Username), nil, &user); err != nil {
		return nil, "", err
	}
	avatar, err := url.Parse(user.AvatarUrls["48x48"])
	if err != nil || !avatar.Query().Has("ownerId") && !publicAvatar(avatar) {
		return nil, "", missing
	}
	return loadJiraAvatar(ctx, clients[0].account, avatar.String())
}

func (a *API) serveGitLabImage(w http.ResponseWriter, req *http.Request) {
	q := req.URL.Query()
	if !q.Has("siteId") || q.Get("host") == "" || q.Get("path") == "" {
		http.NotFound(w, req)
		return
	}
	r := Request{
		Provider:  "GitLab",
		Name:      q.Get("repo"),
		SpaceID:   q.Get("spaceId"),
		ProjectID: q.Get("projectId"),
		Username:  q.Get("user"),
		Account:   tracker.Account{SiteID: q.Get("siteId")},
	}
	data, kind, err := a.gitLabImage(req.Context(), r, q.Get("host"), q.Get("path"))
	if err != nil {
		w.Header().Set("Cache-Control", map[bool]string{true: "private, max-age=600", false: "no-store"}[r.Name == ""])
		http.NotFound(w, req)
		return
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Cache-Control", "private, max-age=900")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	_, _ = w.Write(data)
}
