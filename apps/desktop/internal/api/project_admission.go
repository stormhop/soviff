package api

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/kballard/go-shellquote"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

func projectDestination(parent, name string) (string, error) {
	if !filepath.IsAbs(parent) || name == "" || name == "." || name == ".." || filepath.Base(name) != name {
		return "", errors.New("Choose a parent directory and a folder name")
	}
	parent, err := filepath.EvalSymlinks(parent)
	if err != nil {
		return "", err
	}
	dest := filepath.Join(parent, name)
	if _, err = os.Lstat(dest); !os.IsNotExist(err) {
		if err == nil {
			err = errors.New("Destination already exists")
		}
		return "", err
	}
	return dest, nil
}

type scannedRepository struct {
	Path     string `json:"path"`
	Relative string `json:"relative"`
}

func scanRepositories(ctx context.Context, parent string) ([]scannedRepository, error) {
	if !filepath.IsAbs(parent) {
		return nil, errors.New("Choose a directory")
	}
	parent, err := filepath.EvalSymlinks(parent)
	if err != nil {
		return nil, err
	}
	paths := []scannedRepository{}
	err = filepath.WalkDir(parent, func(path string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			return err
		}
		if !d.IsDir() {
			if path == parent {
				return errors.New("Choose a directory")
			}
			return nil
		}
		if d.Name() == ".git" {
			return filepath.SkipDir
		}
		if path == parent {
			return nil
		}
		rel, _ := filepath.Rel(parent, path)
		if _, err := os.Lstat(filepath.Join(path, ".git")); err == nil {
			if root, e := Root(path); e == nil && sameDirectory(root, path) {
				paths = append(paths, scannedRepository{Path: path, Relative: filepath.ToSlash(rel)})
			}
			return filepath.SkipDir
		}
		if strings.Count(rel, string(filepath.Separator)) >= 2 {
			return filepath.SkipDir
		}
		return nil
	})
	return paths, err
}

func (a *API) admission(ctx context.Context, route string, req Request) (any, error) {
	switch route {
	case "project/scan":
		return scanRepositories(ctx, req.Dir)
	case "project/import":
		if len(req.Repos) == 0 {
			return nil, errors.New("Select repositories to import")
		}
		group := ""
		if strings.TrimSpace(req.Name) != "" {
			group = uuid.NewString()
		}
		projects := make([]model.Project, 0, len(req.Repos))
		for _, path := range req.Repos {
			root, err := Root(path)
			if err != nil {
				return nil, err
			}
			p := workspaces.Project(root, "git", time.Now().UTC())
			p.AgentTrust = "trusted"
			p.Icon = detectLocalProjectIcon(root)
			p.SpaceID = req.SpaceID
			p.ProjectGroupID = group
			p.ProjectGroupName = strings.TrimSpace(req.Name)
			projects = append(projects, p)
		}
		imported, err := a.Harness.db.ImportProjects(projects)
		for i := 0; err == nil && i < len(imported); i++ {
			imported[i], err = a.placeProject(imported[i])
		}
		if err == nil {
			a.enrichProjectIcons(imported, true)
		}
		return imported, err
	case "project/create":
		dest, err := projectDestination(req.Dir, req.Name)
		if err != nil {
			return nil, err
		}
		if req.Action != "git" && req.Action != "folder" {
			return nil, errors.New("Choose a repository or folder")
		}
		if err = os.Mkdir(dest, 0755); err != nil {
			return nil, err
		}
		if req.Action == "git" {
			if _, err = git(dest, "init", "--quiet"); err != nil {
				return nil, err
			}
		}
		project := workspaces.Project(dest, req.Action, time.Now().UTC())
		project.AgentTrust = "trusted"
		project.SpaceID = req.SpaceID
		if err := a.Harness.db.AddProject(project); err != nil {
			return nil, err
		}
		added, err := a.Harness.db.ProjectAtPath(dest)
		if err != nil {
			return nil, err
		}
		return a.placeProject(added)
	}
	spec := pty.Spec{ID: uuid.NewString(), WorkspaceID: "onboarding", Cwd: a.Store.Dir}
	switch route {
	case "project/clone":
		dest, err := projectDestination(req.Dir, req.Name)
		if err != nil {
			return nil, err
		}
		if strings.TrimSpace(req.Text) == "" {
			return nil, errors.New("Enter a repository URL")
		}
		spec.Cwd = filepath.Dir(dest)
		spec.Title = "Clone " + req.Name
		binary, err := executable("git")
		if err != nil {
			return nil, err
		}
		args := []string{"-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.http.allow=always", "-c", "protocol.git.allow=always", "-c", "protocol.ssh.allow=always", "-c", "protocol.file.allow=always", "clone", "--progress", "--", req.Text, dest}
		if err = setOnboardingCommand(&spec, binary, args); err != nil {
			return nil, err
		}
	case "onboarding/login":
		commands := map[string][]string{"codex": {"codex", "login"}, "claude": {"claude", "auth", "login"}, "GitHub": {"gh", "auth", "login", "--hostname", "github.com"}, "GitLab": {"glab", "auth", "login", "--hostname", "gitlab.com"}}
		command, ok := commands[req.Provider]
		if !ok {
			p, err := a.Harness.savedProvider(req.Provider)
			if err == nil && isAntigravity(p) && len(p.LoginArgs) > 0 {
				env, profileErr := a.Harness.profileEnvironment(p, "")
				if profileErr != nil {
					return nil, profileErr
				}
				spec.Env = append(spec.Env, env...)
				command = append([]string{p.Binary}, p.LoginArgs...)
				ok = true
			}
		}
		if !ok {
			return nil, errors.New("Unknown sign-in provider")
		}
		spec.Title = req.Provider + " sign in"
		binary, err := executable(command[0])
		if p, providerErr := a.Harness.savedProvider(req.Provider); providerErr == nil && localAgent(p) {
			binary, err = a.Harness.agentExecutable(p)
		}
		if err != nil {
			return nil, err
		}
		if runtime.GOOS == "windows" && req.Provider == "antigravity" {
			spec.Env = append(spec.Env, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true")
		}
		if err = setOnboardingCommand(&spec, binary, command[1:]); err != nil {
			return nil, err
		}
	default:
		return nil, errors.New("Unknown project operation")
	}
	var info pty.Info
	err := a.terminals.Call(ctx, a.Store.Dir, "open", pty.Request{Spec: spec}, &info)
	return info, err
}

func setOnboardingCommand(spec *pty.Spec, binary string, args []string) error {
	if runtime.GOOS == "windows" {
		cmd := provider.Command(binary, args...)
		if cmd.Err != nil {
			return cmd.Err
		}
		spec.Shell = cmd.Path
		if len(cmd.Args) > 1 {
			spec.Args = append([]string(nil), cmd.Args[1:]...)
		} else {
			spec.Args = nil
		}
		return nil
	}
	spec.Script = "exec " + shellquote.Join(append([]string{binary}, args...)...)
	return nil
}
