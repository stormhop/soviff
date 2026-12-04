package api

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

func (a *API) composerSkills(req Request) ([]string, error) {
	var path string
	if req.WorkspaceID != "" {
		w, err := a.Harness.availableWorkspace(req.WorkspaceID)
		if err != nil {
			return nil, err
		}
		path = w.Path
	} else {
		var err error
		path, err = Root(req.Repo)
		if err != nil {
			return nil, err
		}
	}
	return workspaceSkillNames(path, req.Provider)
}

func workspaceSkillNames(path, provider string) ([]string, error) {
	dirs := []string{".agents/skills"}
	switch provider {
	case "claude":
		dirs = []string{".claude/skills"}
	case "codex":
		dirs = append(dirs, ".codex/skills")
	default:
		return []string{}, nil
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	names := []string{}
	seen := map[string]bool{}
	for _, dir := range dirs {
		entries, err := fs.ReadDir(root.FS(), dir)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			name := entry.Name()
			if seen[name] || strings.ContainsAny(name, " \t\r\n") {
				continue
			}
			info, err := root.Stat(filepath.Join(dir, name, "SKILL.md"))
			if err == nil && info.Mode().IsRegular() {
				names = append(names, name)
				seen[name] = true
			}
		}
	}
	sort.Strings(names)
	return names, nil
}
