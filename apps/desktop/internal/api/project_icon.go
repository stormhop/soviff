package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const (
	maxLocalProjectIconBytes  = 192 * 1024
	maxRemoteProjectIconBytes = 256 * 1024
	maxHTMLIconScanBytes      = 256 * 1024
	iconFetchTimeout          = 8 * time.Second
)

var localProjectIconStems = []string{
	"favicon",
	"public/favicon",
	"app/favicon",
	"app/icon",
	"src/favicon",
	"src/app/icon",
	"assets/favicon",
	"assets/icon",
	"static/favicon",
	"logo",
	"public/logo",
	"public/icon",
	"src-tauri/icons/icon",
	"app-icon",
	"icon",
}

var localProjectIconExts = []string{".png", ".webp"}

var localProjectHTMLCandidates = []string{
	"index.html",
	"public/index.html",
	"src/index.html",
	"app/root.tsx",
	"src/root.tsx",
	"app/routes/__root.tsx",
	"src/routes/__root.tsx",
}

var (
	htmlLinkTagRe  = regexp.MustCompile(`(?i)<link\b[^>]*>`)
	htmlRelIconRe  = regexp.MustCompile(`(?i)\brel=["'](?:icon|shortcut icon)["']`)
	htmlHrefAttrRe = regexp.MustCompile(`(?i)\bhref=["']([^"'?#]+)`)
)

func (a *API) projectIconClient() *http.Client {
	if a.iconClient != nil {
		return a.iconClient
	}
	return &http.Client{Timeout: iconFetchTimeout}
}

func encodeProjectIconBytes(data []byte, source, label string) *model.ProjectIcon {
	if len(data) == 0 || len(data) > maxRemoteProjectIconBytes {
		return nil
	}
	mime := http.DetectContentType(data)
	switch mime {
	case "image/png", "image/jpeg", "image/webp":
	default:
		return nil
	}
	return &model.ProjectIcon{
		Type:   "image",
		Src:    "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data),
		Source: source,
		Label:  label,
	}
}

func readLocalProjectIconFile(root, rel string) *model.ProjectIcon {
	clean := path.Clean(strings.ReplaceAll(strings.TrimPrefix(rel, "/"), "\\", "/"))
	if clean == "." || clean == "" || strings.HasPrefix(clean, "..") || strings.Contains(clean, "/../") {
		return nil
	}
	full := filepath.Join(root, filepath.FromSlash(clean))
	info, err := os.Stat(full)
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > maxLocalProjectIconBytes {
		return nil
	}
	data, err := os.ReadFile(full)
	if err != nil {
		return nil
	}
	return encodeProjectIconBytes(data, "file", clean)
}

func extractHTMLIconHref(content string) string {
	for _, tag := range htmlLinkTagRe.FindAllString(content, -1) {
		if !htmlRelIconRe.MatchString(tag) {
			continue
		}
		if m := htmlHrefAttrRe.FindStringSubmatch(tag); len(m) == 2 {
			href := strings.TrimSpace(m[1])
			if href == "" || strings.HasPrefix(href, "//") || strings.Contains(href, "://") || strings.HasPrefix(strings.ToLower(href), "data:") {
				continue
			}
			return href
		}
	}
	return ""
}

func detectLocalProjectIcon(repoPath string) *model.ProjectIcon {
	if repoPath == "" {
		return nil
	}
	for _, stem := range localProjectIconStems {
		for _, ext := range localProjectIconExts {
			if icon := readLocalProjectIconFile(repoPath, stem+ext); icon != nil {
				return icon
			}
		}
	}
	for _, candidate := range localProjectHTMLCandidates {
		full := filepath.Join(repoPath, filepath.FromSlash(candidate))
		info, err := os.Stat(full)
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > maxHTMLIconScanBytes {
			continue
		}
		raw, err := os.ReadFile(full)
		if err != nil {
			continue
		}
		href := extractHTMLIconHref(string(raw))
		if href == "" {
			continue
		}
		rootRel := strings.HasPrefix(href, "/")
		trimmed := strings.TrimPrefix(href, "/")
		paths := []string{}
		if !rootRel {
			if dir := path.Dir(candidate); dir != "" && dir != "." {
				paths = append(paths, path.Join(dir, trimmed))
			}
		}
		paths = append(paths, path.Join("public", trimmed), trimmed)
		for _, p := range paths {
			if icon := readLocalProjectIconFile(repoPath, p); icon != nil {
				return icon
			}
		}
	}
	return nil
}

func fetchHTTPImage(ctx context.Context, client *http.Client, rawURL string) []byte {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", "Soviff")
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxRemoteProjectIconBytes+1))
	if err != nil || len(data) == 0 || len(data) > maxRemoteProjectIconBytes {
		return nil
	}
	return data
}

func fetchGitHubAvatarIcon(ctx context.Context, client *http.Client, host, repoPath string) *model.ProjectIcon {
	owner, _, ok := strings.Cut(repoPath, "/")
	if !ok || owner == "" {
		return nil
	}
	avatarURL := "https://" + host + "/" + url.PathEscape(owner) + ".png?size=64"
	data := fetchHTTPImage(ctx, client, avatarURL)
	return encodeProjectIconBytes(data, "github", repoPath)
}

func gitLabIconAPI(ctx context.Context, dir, host, endpoint string) []byte {
	if account := tracker.Hosted(ctx); account.ID != "" {
		data, _ := account.Request(ctx, "GET", endpoint, nil, "", false)
		return data
	}
	ctx, cancel := context.WithTimeout(ctx, iconFetchTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "glab", "api", "--hostname", host, endpoint)
	cmd.Dir = dir
	data, err := cmd.Output()
	if err != nil {
		return nil
	}
	return data
}

func fetchGitLabProjectJSON(ctx context.Context, client *http.Client, dir, host, repoPath string) []byte {
	data := gitLabIconAPI(ctx, dir, host, "projects/"+url.PathEscape(repoPath))
	if len(data) > 0 || tracker.Hosted(ctx).ID != "" {
		return data
	}
	apiURL := "https://" + host + "/api/v4/projects/" + url.PathEscape(repoPath)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, apiURL, nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", "Soviff")
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	data, err = io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return nil
	}
	return data
}

func fetchGitLabAvatarIcon(ctx context.Context, client *http.Client, dir, host, repoPath string, allowNamespace bool) *model.ProjectIcon {
	endpoint := "projects/" + url.PathEscape(repoPath) + "/avatar"
	data := gitLabIconAPI(ctx, dir, host, endpoint)
	if len(data) == 0 && tracker.Hosted(ctx).ID == "" {
		data = fetchHTTPImage(ctx, client, "https://"+host+"/api/v4/"+endpoint)
	}
	if icon := encodeProjectIconBytes(data, "gitlab", repoPath); icon != nil {
		return icon
	}
	raw := fetchGitLabProjectJSON(ctx, client, dir, host, repoPath)
	if len(raw) == 0 {
		return nil
	}
	var payload struct {
		AvatarURL string `json:"avatar_url"`
		Namespace struct {
			AvatarURL string `json:"avatar_url"`
		} `json:"namespace"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil
	}
	candidate := strings.TrimSpace(payload.AvatarURL)
	if candidate == "" && allowNamespace {
		candidate = strings.TrimSpace(payload.Namespace.AvatarURL)
	}
	if strings.HasPrefix(candidate, "/") {
		candidate = "https://" + host + candidate
	}
	u, err := url.Parse(candidate)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return nil
	}
	return encodeProjectIconBytes(fetchHTTPImage(ctx, client, candidate), "gitlab", repoPath)
}

type projectIconSource struct {
	Provider string `json:"provider"`
	Label    string `json:"label"`
}

type projectIconOrigin struct {
	provider string
	host     string
	repo     string
	account  tracker.HostedAccount
}

func (a *API) resolveProjectIconOrigin(ctx context.Context, p model.Project) projectIconOrigin {
	if p.Kind != "git" {
		return projectIconOrigin{}
	}
	host, repo := remoteRepository(p.Path)
	if host == "" || repo == "" {
		return projectIconOrigin{}
	}
	if host == "github.com" || strings.HasSuffix(host, ".github.com") {
		return projectIconOrigin{provider: "GitHub", host: host, repo: repo}
	}
	accounts, err := loadHosted(ctx)
	if err != nil {
		return projectIconOrigin{}
	}
	if accounts, err = a.accountsForProject(accounts, p); err != nil {
		return projectIconOrigin{}
	}
	account := accounts.current("GitLab")
	if account.ID != "" {
		if account.Host != host {
			return projectIconOrigin{}
		}
	} else if !strings.Contains(host, "gitlab") && !strings.HasPrefix(host, "git.") {
		return projectIconOrigin{}
	}
	return projectIconOrigin{provider: "GitLab", host: host, repo: repo, account: account}
}

func (a *API) projectIconRoute(ctx context.Context, route string, req Request) (any, error) {
	if a.Harness == nil || a.Harness.db == nil {
		return nil, errors.New("Workspace store is unavailable")
	}
	p, err := a.Harness.db.Project(req.ID)
	if err != nil {
		return nil, err
	}
	origin := a.resolveProjectIconOrigin(ctx, p)
	if route == "project/icon-source" {
		label := origin.repo
		if origin.provider == "GitHub" {
			label, _, _ = strings.Cut(label, "/")
		}
		return projectIconSource{Provider: origin.provider, Label: label}, nil
	}
	return a.refreshProjectIcon(ctx, p, origin, req.Provider)
}

func (a *API) refreshProjectIcon(ctx context.Context, p model.Project, origin projectIconOrigin, expected string) (model.Project, error) {
	if origin.provider == "" || expected != "" && !strings.EqualFold(expected, origin.provider) {
		return p, errors.New("No matching project origin")
	}
	ctx, cancel := context.WithTimeout(ctx, iconFetchTimeout*2)
	defer cancel()
	var icon *model.ProjectIcon
	switch origin.provider {
	case "GitHub":
		icon = fetchGitHubAvatarIcon(ctx, a.projectIconClient(), origin.host, origin.repo)
	case "GitLab":
		ctx = tracker.WithHosted(ctx, origin.account)
		icon = fetchGitLabAvatarIcon(ctx, a.projectIconClient(), p.Path, origin.host, origin.repo, p.Icon == nil)
	}
	if icon == nil {
		return p, errors.New("Could not load the " + origin.provider + " avatar")
	}
	return a.saveProjectIcon(p, icon)
}

func sameProjectIcon(a, b *model.ProjectIcon) bool {
	return a == b || a != nil && b != nil && *a == *b
}

func (a *API) saveProjectIcon(project model.Project, icon *model.ProjectIcon) (model.Project, error) {
	if sameProjectIcon(project.Icon, icon) {
		return project, nil
	}
	return a.Harness.db.UpdateProject(project.ID, func(cur *model.Project) error {
		if !sameProjectIcon(cur.Icon, project.Icon) {
			return errors.New("The project icon changed during refresh")
		}
		cur.Icon = icon
		return nil
	})
}

func (a *API) enrichProjectIcons(projects []model.Project, added bool) {
	if a.Harness == nil || a.Harness.db == nil || len(projects) == 0 {
		return
	}
	todo := make([]model.Project, 0, len(projects))
	for _, p := range projects {
		if p.ID == "" || p.Path == "" || p.PathUnavailable {
			continue
		}
		if p.Icon != nil {
			if p.Kind != "git" || p.Icon.Type != "image" {
				continue
			}
			if p.Icon.Source != "github" && p.Icon.Source != "gitlab" && !(added && p.Icon.Source == "file") {
				continue
			}
		}
		if _, seen := a.iconAttempts.LoadOrStore(p.ID, struct{}{}); seen {
			continue
		}
		todo = append(todo, p)
	}
	if len(todo) == 0 {
		return
	}
	go func() {
		sem := make(chan struct{}, 4)
		var wg sync.WaitGroup
		for _, p := range todo {
			wg.Add(1)
			go func(project model.Project) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				expected := ""
				if project.Icon != nil {
					expected = project.Icon.Source
					if expected == "file" {
						expected = "gitlab"
					}
				} else if icon := detectLocalProjectIcon(project.Path); icon != nil {
					_, _ = a.saveProjectIcon(project, icon)
					return
				}
				ctx := context.Background()
				origin := a.resolveProjectIconOrigin(ctx, project)
				_, _ = a.refreshProjectIcon(ctx, project, origin, expected)
			}(p)
		}
		wg.Wait()
	}()
}
