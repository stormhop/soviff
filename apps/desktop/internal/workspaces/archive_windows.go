//go:build windows

package workspaces

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
)

func archiveCommand(script string) (string, []string, error) {
	binary, err := gitBashPath()
	if err != nil {
		return "", nil, errors.New("Install Git for Windows to run trusted Bash archive scripts")
	}
	return binary, []string{"--noprofile", "--norc", "-c", script}, nil
}

func gitBashPath() (string, error) {
	paths := []string{}
	if git, err := exec.LookPath("git.exe"); err == nil {
		paths = append(paths, filepath.Join(filepath.Dir(filepath.Dir(git)), "bin", "bash.exe"))
	}
	for _, root := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs")} {
		if root != "" {
			paths = append(paths, filepath.Join(root, "Git", "bin", "bash.exe"))
		}
	}
	for _, path := range paths {
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return path, nil
		}
	}
	return "", errors.New("Install Git for Windows to run trusted Bash archive scripts")
}
