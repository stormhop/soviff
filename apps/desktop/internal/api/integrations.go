package api

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/jira"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type IntegrationCLIStatus struct {
	Provider      string `json:"provider"`
	Status        string `json:"status"`
	Installed     bool   `json:"installed"`
	Authenticated bool   `json:"authenticated"`
	Account       string `json:"account,omitempty"`
	Host          string `json:"host,omitempty"`
	Error         string `json:"error,omitempty"`
}

type JiraConnectionStatus struct {
	Connected            bool                      `json:"connected"`
	Viewer               *jira.Viewer              `json:"viewer"`
	Sites                []tracker.JiraSiteSummary `json:"sites"`
	ActiveSiteID         string                    `json:"activeSiteId,omitempty"`
	SupportsScopedTokens bool                      `json:"supportsScopedTokens"`
}

type JiraActionResult struct {
	OK     bool                  `json:"ok"`
	Error  string                `json:"error,omitempty"`
	Status *JiraConnectionStatus `json:"status,omitempty"`
}

type IntegrationsStatus struct {
	GitHub IntegrationCLIStatus `json:"github"`
	GitLab IntegrationCLIStatus `json:"gitlab"`
	Jira   JiraConnectionStatus `json:"jira"`
}

var ghLoginPattern = regexp.MustCompile(`(?i)github\.com\s+(?:account\s+|as\s+)?([a-z0-9][a-z0-9-]*)`)
var glabLoginPattern = regexp.MustCompile(`(?i)logged in to\s+([^\s]+)\s+as\s+([^\s(]+)`)

var integrationHTTPClient *http.Client

func probeGitHubCLI(ctx context.Context) IntegrationCLIStatus {
	host := strings.TrimSpace(os.Getenv("GH_HOST"))
	if host == "" {
		host = "github.com"
	}
	res := IntegrationCLIStatus{Provider: "github", Host: host, Status: "not-installed"}
	path, err := executable("gh")
	if err != nil {
		return res
	}
	res.Installed = true
	vCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := exec.CommandContext(vCtx, path, "--version").Run(); err != nil {
		res.Status = "unavailable"
		res.Error = "GitHub CLI is unavailable"
		return res
	}
	aCtx, cancelAuth := context.WithTimeout(ctx, 10*time.Second)
	defer cancelAuth()
	out, err := exec.CommandContext(aCtx, path, "auth", "status", "--hostname", host).CombinedOutput()
	text := string(out)
	authenticated := err == nil || strings.Contains(text, "Logged in") || strings.Contains(text, "Active account: true")
	if !authenticated {
		if errors.Is(aCtx.Err(), context.DeadlineExceeded) {
			tCtx, cancelToken := context.WithTimeout(ctx, 2*time.Second)
			defer cancelToken()
			tokenOut, tokenErr := exec.CommandContext(tCtx, path, "auth", "token", "--hostname", host).Output()
			if tokenErr == nil && strings.TrimSpace(string(tokenOut)) != "" {
				authenticated = true
			}
		}
	}
	if !authenticated {
		res.Status = "not-authenticated"
		return res
	}
	res.Authenticated = true
	res.Status = "connected"
	if m := ghLoginPattern.FindStringSubmatch(text); len(m) > 1 {
		res.Account = m[1]
	}
	return res
}

func probeGitLabCLI(ctx context.Context) IntegrationCLIStatus {
	host := strings.TrimSpace(os.Getenv("GITLAB_HOST"))
	if host == "" {
		host = "gitlab.com"
	}
	res := IntegrationCLIStatus{Provider: "gitlab", Host: host, Status: "not-installed"}
	path, err := executable("glab")
	if err != nil {
		return res
	}
	res.Installed = true
	env := append(os.Environ(), "GLAB_CHECK_UPDATE=false", "GLAB_SEND_TELEMETRY=false")
	vCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	vCmd := exec.CommandContext(vCtx, path, "--version")
	vCmd.Env = env
	if err := vCmd.Run(); err != nil {
		res.Status = "unavailable"
		res.Error = "GitLab CLI is unavailable"
		return res
	}
	aCtx, cancelAuth := context.WithTimeout(ctx, 10*time.Second)
	defer cancelAuth()
	aCmd := exec.CommandContext(aCtx, path, "auth", "status", "--hostname", host)
	aCmd.Env = env
	out, err := aCmd.CombinedOutput()
	text := string(out)
	authenticated := err == nil || strings.Contains(text, "Logged in")
	if !authenticated && errors.Is(aCtx.Err(), context.DeadlineExceeded) {
		tCtx, cancelToken := context.WithTimeout(ctx, 2*time.Second)
		defer cancelToken()
		tCmd := exec.CommandContext(tCtx, path, "config", "get", "token", "--host", host)
		tCmd.Env = env
		tokenOut, tokenErr := tCmd.Output()
		if tokenErr == nil && strings.TrimSpace(string(tokenOut)) != "" {
			authenticated = true
		}
	}
	if !authenticated {
		res.Status = "not-authenticated"
		return res
	}
	res.Authenticated = true
	res.Status = "connected"
	if m := glabLoginPattern.FindStringSubmatch(text); len(m) > 2 {
		res.Host = m[1]
		res.Account = m[2]
	}
	return res
}

func jiraStatusSnapshot(ctx context.Context) JiraConnectionStatus {
	status := JiraConnectionStatus{
		Sites:                []tracker.JiraSiteSummary{},
		SupportsScopedTokens: true,
	}
	store, err := tracker.LoadJiraStore(ctx)
	if err != nil || len(store.Sites) == 0 {
		return status
	}
	status.Connected = true
	status.ActiveSiteID = store.ActiveSiteID
	for _, site := range store.Sites {
		status.Sites = append(status.Sites, site.Summary())
	}
	if active, ok := store.Active(); ok {
		status.ActiveSiteID = active.ID
		status.Viewer = &jira.Viewer{
			AccountID:   active.AccountID,
			DisplayName: active.DisplayName,
			Email:       active.Email,
		}
	}
	return status
}

func (a *API) integrationsRoute(ctx context.Context, route string, r Request) (any, error) {
	switch route {
	case "integrations/status":
		return IntegrationsStatus{
			GitHub: probeGitHubCLI(ctx),
			GitLab: probeGitLabCLI(ctx),
			Jira:   jiraStatusSnapshot(ctx),
		}, nil
	case "integrations/cli-status":
		switch strings.ToLower(strings.TrimSpace(r.Provider)) {
		case "github", "gh":
			return probeGitHubCLI(ctx), nil
		case "gitlab", "glab":
			return probeGitLabCLI(ctx), nil
		default:
			return map[string]IntegrationCLIStatus{
				"github": probeGitHubCLI(ctx),
				"gitlab": probeGitLabCLI(ctx),
			}, nil
		}
	case "integrations/cli-login":
		if a.SignIn == nil {
			return nil, errors.New("Copy the sign-in command and run it in a terminal")
		}
		switch strings.ToLower(strings.TrimSpace(r.Provider)) {
		case "github", "gh":
			path, err := executable("gh")
			if err != nil {
				return nil, errors.New("Install the GitHub CLI (gh) first")
			}
			host := strings.TrimSpace(os.Getenv("GH_HOST"))
			if host == "" {
				host = "github.com"
			}
			if err := a.SignIn(ctx, path, []string{"auth", "login", "--hostname", host}); err != nil {
				return nil, err
			}
			return map[string]bool{"ok": true}, nil
		case "gitlab", "glab":
			path, err := executable("glab")
			if err != nil {
				return nil, errors.New("Install the GitLab CLI (glab) first")
			}
			host := strings.TrimSpace(os.Getenv("GITLAB_HOST"))
			if host == "" {
				host = "gitlab.com"
			}
			if err := a.SignIn(ctx, path, []string{"auth", "login", "--hostname", host}); err != nil {
				return nil, err
			}
			return map[string]bool{"ok": true}, nil
		default:
			return nil, errors.New("Unknown integration provider")
		}
	case "integrations/jira/status":
		return jiraStatusSnapshot(ctx), nil
	case "integrations/jira/select":
		store, err := tracker.LoadJiraStore(ctx)
		if err != nil {
			return nil, err
		}
		if store.Find(r.ID) == nil {
			return nil, errors.New("Jira account not found")
		}
		store.ActiveSiteID = r.ID
		if err = tracker.SaveJiraStore(ctx, store); err != nil {
			return nil, err
		}
		return jiraStatusSnapshot(ctx), nil
	case "integrations/jira/connect":
		authType := strings.TrimSpace(r.Account.AuthType)
		if authType != "server" {
			authType = "cloud"
		}
		viewer, siteURL, gatewayURL, err := jira.VerifyCredentials(ctx, integrationHTTPClient, r.Account.Site, r.Account.Email, r.Account.Token, authType)
		if err != nil {
			return JiraActionResult{OK: false, Error: err.Error()}, nil
		}
		store, loadErr := tracker.LoadJiraStore(ctx)
		if loadErr != nil && tracker.HasJiraStore(ctx) {
			return nil, loadErr
		}
		site := tracker.JiraAccount{
			ID:          jira.SiteID(siteURL, strings.TrimSpace(r.Account.Email), authType),
			SiteURL:     siteURL,
			Email:       strings.TrimSpace(r.Account.Email),
			Token:       strings.TrimSpace(r.Account.Token),
			DisplayName: jira.SiteDisplayName(siteURL),
			AccountID:   viewer.AccountID,
			AuthType:    authType,
			APIBaseURL:  gatewayURL,
		}
		if authType == "server" || site.Email == "" {
			site.ID = site.ID + ":" + viewer.AccountID
			site.DisplayName += " · " + viewer.DisplayName
			for _, old := range store.Sites {
				if old.SiteURL == siteURL && old.AccountID == viewer.AccountID {
					site.ID = old.ID
				}
			}
		}
		store.Upsert(site)
		if err := tracker.SaveJiraStore(ctx, store); err != nil {
			return JiraActionResult{OK: false, Error: err.Error()}, nil
		}
		snap := jiraStatusSnapshot(ctx)
		return JiraActionResult{OK: true, Status: &snap}, nil
	case "integrations/jira/test":
		store, err := tracker.LoadJiraStore(ctx)
		if err != nil || len(store.Sites) == 0 {
			return JiraActionResult{OK: false, Error: "Jira is not connected."}, nil
		}
		var target *tracker.JiraAccount
		if strings.TrimSpace(r.ID) != "" {
			target = store.Find(strings.TrimSpace(r.ID))
		} else if active, ok := store.Active(); ok {
			target = &active
		}
		if target == nil {
			return JiraActionResult{OK: false, Error: "Selected Jira site was not found."}, nil
		}
		if _, _, _, err := jira.VerifyCredentials(ctx, integrationHTTPClient, target.SiteURL, target.Email, target.Token, target.AuthType); err != nil {
			return JiraActionResult{OK: false, Error: err.Error()}, nil
		}
		return JiraActionResult{OK: true}, nil
	case "integrations/jira/disconnect":
		store, loadErr := tracker.LoadJiraStore(ctx)
		if loadErr != nil && tracker.HasJiraStore(ctx) {
			return nil, loadErr
		}
		store.Remove(strings.TrimSpace(r.ID))
		if err := tracker.SaveJiraStore(ctx, store); err != nil {
			return nil, err
		}
		return jiraStatusSnapshot(ctx), nil
	default:
		return nil, errors.New("Unknown integration operation")
	}
}
