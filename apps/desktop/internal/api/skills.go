package api

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/skills"
)

type skillInstall struct {
	mu       sync.Mutex
	id       string
	dir      string
	checkout string
	choices  []skills.Candidate
}

func (s *skillInstall) clear() {
	if s.dir != "" {
		_ = os.RemoveAll(s.dir)
	}
	s.id, s.dir, s.checkout, s.choices = "", "", "", nil
}

type skillPreview struct {
	ID     string             `json:"id"`
	Skills []skills.Candidate `json:"skills"`
}

var cloneSkills = func(ctx context.Context, remote skills.Remote, dest string) error {
	git, err := executable("git")
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	args := []string{"-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "core.hooksPath=" + os.DevNull, "clone", "--quiet", "--depth", "1", "--single-branch"}
	if remote.Ref != "" {
		args = append(args, "--branch", remote.Ref)
	}
	cmd := exec.CommandContext(ctx, git, append(args, "--", remote.URL, dest)...)
	cmd.Env = append(cliEnvironment(), "GIT_TERMINAL_PROMPT=0", "GIT_LFS_SKIP_SMUDGE=1")
	hideCmdWindow(cmd)
	out, err := cmd.CombinedOutput()
	if ctx.Err() != nil {
		return errors.New("Downloading the repository took too long")
	}
	if err != nil {
		if text := strings.TrimSpace(string(out)); text != "" {
			return errors.New(text)
		}
	}
	return err
}

func (h *Harness) agentHomes() (map[string]string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	catalog, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	roots := map[string]string{}
	for kind, key := range map[string]string{"codex": "CODEX_HOME", "claude": "CLAUDE_CONFIG_DIR"} {
		root := os.Getenv(key)
		if agent, err := h.accountProvider(kind); err == nil && agent.Env[key] != "" {
			root = agent.Env[key]
		}
		if id := catalog.Active[kind]; id != "" {
			root, _, err = accounts.Path(h.store.Dir, kind, id)
			if err != nil {
				return nil, err
			}
		}
		if root == "" {
			root = filepath.Join(home, "."+kind)
		}
		roots[kind] = root
	}
	return roots, nil
}

func (a *API) skillSources() ([]skills.Source, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	roots, err := a.Harness.agentHomes()
	if err != nil {
		return nil, err
	}
	gemini := filepath.Join(home, ".gemini")
	sources := []skills.Source{
		{ID: "home:agents", Folder: "agents", Label: "Shared agent skills", Path: filepath.Join(home, ".agents", "skills"), Kind: skills.KindHome, Agents: []string{"codex"}, Writable: true},
		{ID: "home:claude", Folder: "claude", Label: "Claude Code", Path: filepath.Join(roots["claude"], "skills"), Kind: skills.KindHome, Agents: []string{"claude"}, Writable: true},
		{ID: "home:codex", Folder: "codex", Label: "Codex", Path: filepath.Join(roots["codex"], "skills"), Kind: skills.KindHome, Agents: []string{"codex"}, Writable: true},
		{ID: "home:antigravity", Folder: "antigravity", Label: "Antigravity", Path: filepath.Join(gemini, "config", "skills"), Kind: skills.KindHome, Agents: []string{"antigravity"}, Writable: true},
	}
	projects, err := a.Harness.db.Projects()
	if err != nil {
		return nil, err
	}
	for _, project := range projects {
		for _, folder := range []struct {
			name   string
			label  string
			agents []string
		}{{"agents", "Shared agent skills", []string{"codex", "antigravity"}}, {"claude", "Claude Code", []string{"claude"}}, {"codex", "Codex", []string{"codex"}}} {
			sources = append(sources, skills.Source{
				ID: project.ID + ":" + folder.name, Folder: folder.name, Label: folder.label,
				Path: filepath.Join(project.Path, "."+folder.name, "skills"), Kind: skills.KindProject,
				Agents: folder.agents, ProjectID: project.ID, Project: project.DisplayName, Writable: !project.PathUnavailable,
			})
		}
	}
	return append(sources,
		skills.Source{ID: "plugin:claude", Folder: "claude-plugins", Label: "Claude Code plugins", Path: filepath.Join(roots["claude"], "plugins"), Kind: skills.KindPlugin, Agents: []string{"claude"}},
		skills.Source{ID: "plugin:codex", Folder: "codex-plugins", Label: "Codex plugins", Path: filepath.Join(roots["codex"], "plugins", "cache"), Kind: skills.KindPlugin, Agents: []string{"codex"}},
		skills.Source{ID: "plugin:antigravity", Folder: "antigravity-builtin", Label: "Antigravity built-in skills", Path: filepath.Join(gemini, "antigravity-cli", "builtin", "skills"), Kind: skills.KindPlugin, Agents: []string{"antigravity"}},
	), nil
}

func (a *API) skillsRoute(ctx context.Context, route string, req Request) (any, error) {
	if a.Harness == nil || a.Harness.db == nil {
		return nil, errors.New("Workspace store is unavailable")
	}
	switch route {
	case "skills/preview":
		return a.previewSkills(ctx, req.URL)
	case "skills/preview/cancel":
		a.skillInstall.mu.Lock()
		defer a.skillInstall.mu.Unlock()
		if a.skillInstall.id == req.ID {
			a.skillInstall.clear()
		}
		return true, nil
	}
	sources, err := a.skillSources()
	if err != nil {
		return nil, err
	}
	switch route {
	case "skills/list":
		return skills.Scan(sources), nil
	case "skills/create", "skills/install":
		var targets []skills.Source
		for _, source := range sources {
			if slices.Contains(req.IDs, source.ID) {
				targets = append(targets, source)
			}
		}
		if len(targets) == 0 || len(targets) != len(req.IDs) {
			return nil, errors.New("Choose a folder for the skill")
		}
		if route == "skills/create" {
			return skills.Create(req.Name, req.Text, req.Content, targets)
		}
		return a.installSkills(req, targets)
	}
	skill, err := findSkill(sources, req.Path)
	if err != nil {
		return nil, err
	}
	switch route {
	case "skills/read":
		return readEditorFilePath(skill.Path)
	case "skills/save":
		if skill.Managed {
			return nil, errors.New("This skill is managed by its plugin or agent")
		}
		if err := skills.Validate(req.Content); err != nil {
			return nil, err
		}
		return a.writeEditorFilePath(skill.Path, req)
	case "skills/reveal":
		return true, openLocalFile(filepath.Dir(skill.Path), filepath.Base(skill.Path), "finder")
	case "skills/delete":
		return true, skills.Remove(skill, func(path string) error { return trashLocalPath(ctx, path) })
	}
	return nil, errors.New("Unknown skills request")
}

func findSkill(sources []skills.Source, path string) (skills.Skill, error) {
	for _, skill := range skills.Scan(sources).Skills {
		if skill.Path == path {
			return skill, nil
		}
	}
	return skills.Skill{}, errors.New("The skill is no longer there. Refresh the list")
}

func (a *API) previewSkills(ctx context.Context, link string) (skillPreview, error) {
	remote, err := skills.ParseRemote(link)
	if err != nil {
		return skillPreview{}, err
	}
	dir, err := os.MkdirTemp("", "soviff-skills-")
	if err != nil {
		return skillPreview{}, err
	}
	checkout := filepath.Join(dir, strings.TrimSuffix(filepath.Base(remote.URL), ".git"))
	if err = cloneSkills(ctx, remote, checkout); err != nil {
		return skillPreview{}, errors.Join(err, os.RemoveAll(dir))
	}
	choices, err := skills.Candidates(checkout, remote.Path)
	if err != nil {
		return skillPreview{}, errors.Join(err, os.RemoveAll(dir))
	}
	pending := &a.skillInstall
	pending.mu.Lock()
	defer pending.mu.Unlock()
	pending.clear()
	pending.id, pending.dir, pending.checkout, pending.choices = uuid.NewString(), dir, checkout, choices
	return skillPreview{ID: pending.id, Skills: choices}, nil
}

type skillInstallResult struct {
	Installed []string          `json:"installed"`
	Failed    map[string]string `json:"failed"`
}

func (a *API) installSkills(req Request, targets []skills.Source) (skillInstallResult, error) {
	result := skillInstallResult{Installed: []string{}, Failed: map[string]string{}}
	pending := &a.skillInstall
	pending.mu.Lock()
	defer pending.mu.Unlock()
	if pending.id == "" || pending.id != req.ID {
		return result, errors.New("The download has expired. Open the link again")
	}
	if len(req.Paths) == 0 {
		return result, errors.New("Choose at least one skill")
	}
	for _, id := range req.Paths {
		if !slices.ContainsFunc(pending.choices, func(c skills.Candidate) bool { return c.ID == id }) {
			return result, errors.New("Choose at least one skill")
		}
	}
	for _, id := range req.Paths {
		if _, err := skills.Install(filepath.Join(pending.checkout, filepath.FromSlash(id)), targets); err != nil {
			result.Failed[id] = err.Error()
		} else {
			result.Installed = append(result.Installed, id)
		}
	}
	if len(result.Failed) == 0 {
		pending.clear()
	}
	return result, nil
}
