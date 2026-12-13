package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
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

var projectIconHTTPClient = &http.Client{Timeout: iconFetchTimeout}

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

func fetchGitLabProjectJSON(ctx context.Context, client *http.Client, dir, host, repoPath string) []byte {
	if account := tracker.Hosted(ctx); account.ID != "" {
		data, _ := account.Request(ctx, "GET", "projects/"+url.PathEscape(repoPath), nil, "", false)
		return data
	}
	if _, err := exec.LookPath("glab"); err == nil {
		glabCtx, cancel := context.WithTimeout(ctx, iconFetchTimeout)
		cmd := exec.CommandContext(glabCtx, "glab", "api", "projects/"+url.PathEscape(repoPath))
		cmd.Dir = dir
		data, err := cmd.Output()
		cancel()
		if err == nil && len(data) > 0 {
			return data
		}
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
	data, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return nil
	}
	return data
}

func fetchGitLabAvatarIcon(ctx context.Context, client *http.Client, dir, host, repoPath string) *model.ProjectIcon {
	if account := tracker.Hosted(ctx); account.ID != "" {
		data, err := account.Request(ctx, "GET", "projects/"+url.PathEscape(repoPath)+"/avatar", nil, "", false)
		if err == nil {
			if icon := encodeProjectIconBytes(data, "gitlab", repoPath); icon != nil {
				return icon
			}
		}
	} else if _, err := exec.LookPath("glab"); err == nil {
		glabCtx, cancel := context.WithTimeout(ctx, iconFetchTimeout)
		cmd := exec.CommandContext(glabCtx, "glab", "api", "projects/"+url.PathEscape(repoPath)+"/avatar")
		cmd.Dir = dir
		data, err := cmd.Output()
		cancel()
		if err == nil {
			if icon := encodeProjectIconBytes(data, "gitlab", repoPath); icon != nil {
				return icon
			}
		}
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
	candidates := []string{strings.TrimSpace(payload.AvatarURL), strings.TrimSpace(payload.Namespace.AvatarURL)}
	for _, candidate := range candidates {
		if candidate == "" {
			continue
		}
		if strings.HasPrefix(candidate, "/") {
			candidate = "https://" + host + candidate
		}
		u, err := url.Parse(candidate)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") {
			continue
		}
		if data := fetchHTTPImage(ctx, client, candidate); len(data) > 0 {
			if icon := encodeProjectIconBytes(data, "gitlab", repoPath); icon != nil {
				return icon
			}
		}
	}
	return nil
}

func detectRemoteProjectIcon(ctx context.Context, client *http.Client, dir string) *model.ProjectIcon {
	host, repoPath := remoteRepository(dir)
	if host == "" || repoPath == "" {
		return nil
	}
	accounts, err := loadHosted(ctx)
	if err != nil {
		return nil
	}
	if a := accounts.current("GitLab"); a.ID != "" {
		if a.Host == host {
			return fetchGitLabAvatarIcon(tracker.WithHosted(ctx, a), client, dir, host, repoPath)
		}
		if host == "gitlab.com" || strings.Contains(host, "gitlab") || strings.HasPrefix(host, "git.") {
			return nil
		}
	}
	if host == "github.com" || strings.HasSuffix(host, ".github.com") {
		return fetchGitHubAvatarIcon(ctx, client, host, repoPath)
	}
	if host == "gitlab.com" || strings.Contains(host, "gitlab") || strings.HasPrefix(host, "git.") {
		return fetchGitLabAvatarIcon(ctx, client, dir, host, repoPath)
	}
	return nil
}

func (a *API) enrichProjectIcons(projects []model.Project) {
	if a.Harness == nil || a.Harness.db == nil || len(projects) == 0 {
		return
	}
	todo := make([]model.Project, 0, len(projects))
	for _, p := range projects {
		if p.ID == "" || p.Path == "" || p.Icon != nil {
			continue
		}
		if _, seen := a.iconAttempts.LoadOrStore(p.ID, struct{}{}); seen {
			continue
		}
		todo = append(todo, p)
	}
	if len(todo) == 0 {
		return
	}
	db := a.Harness.db
	go func() {
		sem := make(chan struct{}, 4)
		var wg sync.WaitGroup
		for _, p := range todo {
			wg.Add(1)
			go func(project model.Project) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				icon := detectLocalProjectIcon(project.Path)
				if icon == nil && project.Kind == "git" {
					ctx, cancel := context.WithTimeout(context.Background(), iconFetchTimeout*2)
					icon = detectRemoteProjectIcon(ctx, projectIconHTTPClient, project.Path)
					cancel()
				}
				if icon == nil {
					return
				}
				_, _ = db.UpdateProject(project.ID, func(cur *model.Project) error {
					if cur.Icon != nil {
						return nil
					}
					cur.Icon = icon
					return nil
				})
			}(p)
		}
		wg.Wait()
	}()
}
