package api

import (
	"errors"
	"io"
	"os"
	"strings"
)

type ProjectInstruction struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	Exists  bool   `json:"exists"`
	Content string `json:"content"`
}

func readProjectInstructions(repo string) ([]ProjectInstruction, error) {
	rootPath, err := Root(repo)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(rootPath)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	files := make([]ProjectInstruction, 0, 2)
	for _, name := range []string{"AGENTS.md", "CLAUDE.md"} {
		entry := ProjectInstruction{Name: name, Path: name}
		info, statErr := root.Lstat(name)
		if os.IsNotExist(statErr) {
			files = append(files, entry)
			continue
		}
		if statErr != nil {
			return nil, statErr
		}
		if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
			return nil, errors.New(name + " must be a regular file in the project root")
		}
		file, openErr := root.Open(name)
		if openErr != nil {
			return nil, openErr
		}
		data, readErr := io.ReadAll(file)
		file.Close()
		if readErr != nil {
			return nil, readErr
		}
		entry.Exists = true
		entry.Content = string(data)
		files = append(files, entry)
	}
	return files, nil
}

func saveProjectInstruction(repo, path, content string) (ProjectInstruction, error) {
	name := strings.TrimSpace(path)
	if name != "AGENTS.md" && name != "CLAUDE.md" {
		return ProjectInstruction{}, errors.New("Choose AGENTS.md or CLAUDE.md in the project root")
	}
	if len(content) > 1024*1024 {
		return ProjectInstruction{}, errors.New("Instruction file exceeds 1 MB")
	}
	rootPath, err := Root(repo)
	if err != nil {
		return ProjectInstruction{}, err
	}
	root, err := os.OpenRoot(rootPath)
	if err != nil {
		return ProjectInstruction{}, err
	}
	defer root.Close()
	if info, statErr := root.Lstat(name); statErr == nil {
		if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
			return ProjectInstruction{}, errors.New(name + " must be a regular file in the project root")
		}
	} else if !os.IsNotExist(statErr) {
		return ProjectInstruction{}, statErr
	}
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0644)
	if err != nil {
		return ProjectInstruction{}, err
	}
	if _, err = file.Write([]byte(content)); err != nil {
		file.Close()
		return ProjectInstruction{}, err
	}
	if err = file.Close(); err != nil {
		return ProjectInstruction{}, err
	}
	return ProjectInstruction{Name: name, Path: name, Exists: true, Content: content}, nil
}
