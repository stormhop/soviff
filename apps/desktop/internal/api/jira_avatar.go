package api

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const jiraAvatarLimit = 1 << 20

var publicAvatarHosts = []string{"gravatar.com", "wp.com", "atl-paas.net"}

func publicAvatar(u *url.URL) bool {
	if u.Scheme != "https" || u.Port() != "" {
		return false
	}
	for _, host := range publicAvatarHosts {
		if u.Hostname() == host || strings.HasSuffix(u.Hostname(), "."+host) {
			return true
		}
	}
	return false
}

func loadJiraAvatar(ctx context.Context, account tracker.JiraAccount, raw string) ([]byte, string, error) {
	site, err := url.Parse(account.SiteURL)
	if err != nil {
		return nil, "", err
	}
	target, err := url.Parse(raw)
	if err != nil {
		return nil, "", err
	}
	if !target.IsAbs() {
		site.Path = strings.TrimSuffix(site.Path, "/") + "/"
		target = site.ResolveReference(target)
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if integrationHTTPClient != nil {
		client.Transport = integrationHTTPClient.Transport
	}
	for range 3 {
		own := site.Host != "" && target.Scheme == site.Scheme && strings.EqualFold(target.Host, site.Host)
		if target.User != nil || !own && !publicAvatar(target) {
			return nil, "", errors.New("Unexpected avatar address")
		}
		req, err := http.NewRequestWithContext(ctx, "GET", target.String(), nil)
		if err != nil {
			return nil, "", err
		}
		req.Header.Set("User-Agent", "Soviff")
		if own && account.Email != "" {
			req.SetBasicAuth(account.Email, account.Token)
		} else if own {
			req.Header.Set("Authorization", "Bearer "+account.Token)
		}
		res, err := client.Do(req)
		if err != nil {
			return nil, "", err
		}
		data, readErr := io.ReadAll(io.LimitReader(res.Body, jiraAvatarLimit+1))
		res.Body.Close()
		if res.StatusCode/100 == 3 {
			if target, err = target.Parse(res.Header.Get("Location")); err != nil {
				return nil, "", err
			}
			continue
		}
		if readErr != nil || res.StatusCode != http.StatusOK || len(data) == 0 || len(data) > jiraAvatarLimit {
			return nil, "", errors.New("Avatar is unavailable")
		}
		kind := http.DetectContentType(data)
		switch {
		case kind == "image/png", kind == "image/jpeg", kind == "image/gif", kind == "image/webp":
			return data, kind, nil
		case strings.HasPrefix(res.Header.Get("Content-Type"), "image/svg+xml") && bytes.Contains(data, []byte("<svg")):
			return data, "image/svg+xml", nil
		}
		return nil, "", errors.New("Avatar is not an image")
	}
	return nil, "", errors.New("Avatar redirects too many times")
}

func serveJiraAvatar(w http.ResponseWriter, r *http.Request) {
	entries, err := jiraClientsForSite(r.Context(), r.URL.Query().Get("site"))
	if err != nil || len(entries) == 0 {
		http.NotFound(w, r)
		return
	}
	data, kind, err := loadJiraAvatar(r.Context(), entries[0].account, r.URL.Query().Get("url"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	_, _ = w.Write(data)
}
