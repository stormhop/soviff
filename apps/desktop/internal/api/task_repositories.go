package api

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type nearbyRepository struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type remoteRepositoryChoice struct {
	Name     string `json:"name"`
	URL      string `json:"url"`
	Provider string `json:"provider"`
}

type taskRepositoryList struct {
	Nearby []nearbyRepository       `json:"nearby"`
	Remote []remoteRepositoryChoice `json:"remote"`
	Error  string                   `json:"error,omitempty"`
}

var scpRemote = regexp.MustCompile(`^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):(.+)$`)

func (a *API) spaceRepositories(spaceID string) ([]model.Project, error) {
	projects, err := a.Harness.DB().Projects()
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(projects, func(p model.Project) bool {
		return p.Kind != "git" || p.Task != nil || spaceID != "" && p.SpaceID != "" && p.SpaceID != spaceID
	}), nil
}

func repositoryParents(projects []model.Project) []string {
	count := map[string]int{}
	order := []string{}
	for _, p := range projects {
		parent := filepath.Dir(p.Path)
		if count[parent] == 0 {
			order = append(order, parent)
		}
		count[parent]++
	}
	slices.SortStableFunc(order, func(a, b string) int { return count[b] - count[a] })
	return order
}

func nearbyRepositories(projects []model.Project, known map[string]bool, query string) []nearbyRepository {
	home, _ := os.UserHomeDir()
	found := []nearbyRepository{}
	for i, parent := range repositoryParents(projects) {
		if i == 5 {
			break
		}
		if parent == home || parent == filepath.Dir(parent) {
			continue
		}
		entries, err := os.ReadDir(parent)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			path := filepath.Join(parent, entry.Name())
			if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") || known[path] || !strings.Contains(strings.ToLower(entry.Name()), query) {
				continue
			}
			if info, err := os.Lstat(filepath.Join(path, ".git")); err != nil || !info.IsDir() {
				continue
			}
			found = append(found, nearbyRepository{Name: entry.Name(), Path: path})
			if len(found) == 50 {
				return found
			}
		}
	}
	return found
}

func (a *API) taskRepositories(ctx context.Context, req Request) (taskRepositoryList, error) {
	list := taskRepositoryList{Nearby: []nearbyRepository{}, Remote: []remoteRepositoryChoice{}}
	all, err := a.Harness.DB().Projects()
	if err != nil {
		return list, err
	}
	known, connected := map[string]bool{}, map[string]bool{}
	plain := map[string]bool{}
	for _, p := range all {
		known[p.Path] = true
		if p.Kind == "git" && p.Task == nil {
			if host, repo := remoteRepository(p.Path); repo != "" {
				connected[strings.ToLower(host+"/"+repo)] = true
				if remote, err := git(p.Path, "remote", "get-url", "origin"); err == nil && strings.HasPrefix(strings.TrimSpace(remote), "http") {
					plain[strings.ToLower(host)] = true
				}
			}
		}
	}
	projects, err := a.spaceRepositories(req.SpaceID)
	if err != nil {
		return list, err
	}
	query := strings.ToLower(strings.TrimSpace(req.Search))
	list.Nearby = nearbyRepositories(projects, known, query)
	settings, err := a.GetSettings()
	if err != nil {
		return list, err
	}
	hostedMu.RLock()
	accounts, err := loadHosted(ctx)
	hostedMu.RUnlock()
	if err != nil {
		list.Error = err.Error()
		return list, nil
	}
	accounts = accounts.forSpace(settings.Space(req.SpaceID))
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	for _, provider := range []string{"GitLab", "GitHub"} {
		if !accounts.connected(provider) {
			continue
		}
		account := tracker.WithHosted(ctx, accounts.current(provider))
		var found []github.Repository
		if provider == "GitLab" {
			found, err = gitlab.Repositories(account, query)
		} else {
			found, err = github.Repositories(account, query)
		}
		if err != nil {
			list.Error = provider + ": " + sanitizeRemoteText(err.Error())
			continue
		}
		for _, repo := range found {
			host := repo.Host()
			if connected[strings.ToLower(host+"/"+repo.Name)] {
				continue
			}
			address := repo.SSH
			if plain[strings.ToLower(host)] || address == "" {
				address = repo.HTTP
			}
			list.Remote = append(list.Remote, remoteRepositoryChoice{Name: repo.Name, URL: address, Provider: provider})
		}
	}
	return list, nil
}

func remoteIdentity(raw string) (string, string, error) {
	raw = strings.TrimSpace(raw)
	host, path := "", ""
	if match := scpRemote.FindStringSubmatch(raw); match != nil {
		host, path = match[1], match[2]
	} else {
		u, err := url.Parse(raw)
		if err != nil || !slices.Contains([]string{"https", "http", "ssh", "git", "file"}, u.Scheme) || u.Scheme != "file" && u.Hostname() == "" {
			return "", "", errors.New("Enter a repository URL")
		}
		host, path = u.Host, u.Path
	}
	path = strings.TrimSuffix(strings.Trim(path, "/"), ".git")
	if i := strings.Index(path, "/-/"); i >= 0 {
		path = path[:i]
	}
	name := path[strings.LastIndex(path, "/")+1:]
	if name == "" || strings.HasPrefix(name, ".") {
		return "", "", errors.New("Enter a repository URL")
	}
	return strings.ToLower(host + "/" + path), name, nil
}

func (a *API) connectTaskRepository(ctx context.Context, req Request) (any, error) {
	if req.Path != "" {
		if existing, err := a.Harness.DB().ProjectAtPath(req.Path); err == nil {
			return existing, nil
		}
		return a.workspaceRoute("project/add", Request{Query: Query{Path: req.Path}, SpaceID: req.SpaceID})
	}
	address, _, _ := strings.Cut(strings.TrimSpace(req.Text), "/-/")
	identity, name, err := remoteIdentity(address)
	if err != nil {
		return nil, err
	}
	all, err := a.Harness.DB().Projects()
	if err != nil {
		return nil, err
	}
	for _, p := range all {
		if p.Kind != "git" || p.Task != nil {
			continue
		}
		if remote, err := git(p.Path, "remote", "get-url", "origin"); err == nil {
			if known, _, err := remoteIdentity(remote); err == nil && known == identity {
				if req.SpaceID != "" && p.SpaceID != "" && p.SpaceID != req.SpaceID {
					return nil, fmt.Errorf("%s: belongs to another space", p.DisplayName)
				}
				return p, nil
			}
		}
	}
	projects, err := a.spaceRepositories(req.SpaceID)
	if err != nil {
		return nil, err
	}
	parent := ""
	for _, candidate := range repositoryParents(projects) {
		if !directoryUnavailable(candidate) {
			parent = candidate
			break
		}
	}
	if parent == "" {
		if parent, err = os.UserHomeDir(); err != nil {
			return nil, err
		}
	}
	dest := filepath.Join(parent, name)
	if remote, err := git(dest, "remote", "get-url", "origin"); err == nil {
		if known, _, err := remoteIdentity(remote); err == nil && known == identity {
			return a.connectTaskRepository(ctx, Request{Query: Query{Path: dest}, SpaceID: req.SpaceID})
		}
	}
	if dest, err = projectDestination(parent, name); err != nil {
		return nil, fmt.Errorf("%s: %w", filepath.Join(parent, name), err)
	}
	id, err := newID()
	if err != nil {
		return nil, err
	}
	partial := filepath.Join(filepath.Dir(dest), "."+name+".soviff-"+id[:8])
	args := []string{"-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.http.allow=always", "-c", "protocol.git.allow=always", "-c", "protocol.ssh.allow=always", "-c", "protocol.file.allow=always", "clone", "--quiet", "--", address, partial}
	if _, err := gitCommand(ctx, 20*time.Minute, filepath.Dir(dest), nil, []string{"GIT_TERMINAL_PROMPT=0", "GIT_SSH_COMMAND=ssh -oBatchMode=yes"}, args...); err != nil {
		_ = os.RemoveAll(partial)
		return nil, fmt.Errorf("%s: could not clone the repository: %w", name, friendlyRemoteError(err))
	}
	if err := os.Rename(partial, dest); err != nil {
		_ = os.RemoveAll(partial)
		return nil, err
	}
	return a.connectTaskRepository(ctx, Request{Query: Query{Path: dest}, SpaceID: req.SpaceID})
}
