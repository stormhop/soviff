package api

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

type projectFolder struct {
	Repo     string `json:"repo"`
	NeedsGit bool   `json:"needsGit"`
}

func openProjectFolder(path string, initialize bool) (projectFolder, error) {
	if path == "" {
		return projectFolder{}, errors.New("Choose a folder or enter its full path")
	}
	if path == "~" || strings.HasPrefix(path, "~/") {
		home, err := os.UserHomeDir()
		if err != nil {
			return projectFolder{}, err
		}
		path = filepath.Join(home, strings.TrimPrefix(strings.TrimPrefix(path, "~"), "/"))
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return projectFolder{}, err
	}
	folder, err := filepath.EvalSymlinks(absolute)
	if err != nil {
		return projectFolder{}, err
	}
	info, err := os.Stat(folder)
	if err != nil {
		return projectFolder{}, err
	}
	if !info.IsDir() {
		return projectFolder{}, errors.New("Choose a project folder")
	}
	root, err := Root(folder)
	if err == nil {
		return projectFolder{Repo: root}, nil
	}
	if !strings.Contains(err.Error(), "not a git repository") {
		return projectFolder{}, err
	}
	for dir := folder; ; dir = filepath.Dir(dir) {
		if _, statErr := os.Lstat(filepath.Join(dir, ".git")); statErr == nil || !os.IsNotExist(statErr) || filepath.Base(dir) == ".git" {
			return projectFolder{}, err
		}
		if filepath.Dir(dir) == dir {
			break
		}
	}
	if !initialize {
		return projectFolder{Repo: folder, NeedsGit: true}, nil
	}
	if _, err := git(folder, "init", "--quiet"); err != nil {
		return projectFolder{}, err
	}
	root, err = Root(folder)
	return projectFolder{Repo: root}, err
}
