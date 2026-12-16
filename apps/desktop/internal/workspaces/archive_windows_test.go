//go:build windows

package workspaces

import (
	"os"
	"path/filepath"
	"testing"
)

func TestGitBashPathUsesGitForWindowsDistribution(t *testing.T) {
	root := t.TempDir()
	cmdDir := filepath.Join(root, "Git", "cmd")
	bashDir := filepath.Join(root, "Git", "bin")
	if err := os.MkdirAll(cmdDir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(bashDir, 0700); err != nil {
		t.Fatal(err)
	}
	git := filepath.Join(cmdDir, "git.exe")
	bash := filepath.Join(bashDir, "bash.exe")
	if err := os.WriteFile(git, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bash, nil, 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", cmdDir)
	t.Setenv("ProgramFiles", "")
	t.Setenv("ProgramFiles(x86)", "")
	t.Setenv("LOCALAPPDATA", "")
	got, err := gitBashPath()
	if err != nil || got != bash {
		t.Fatal(got, err)
	}
}

func TestGitBashPathIgnoresUnpairedBashOnPath(t *testing.T) {
	root := t.TempDir()
	bash := filepath.Join(root, "bash.exe")
	if err := os.WriteFile(bash, nil, 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", root)
	t.Setenv("ProgramFiles", "")
	t.Setenv("ProgramFiles(x86)", "")
	t.Setenv("LOCALAPPDATA", "")
	if _, err := gitBashPath(); err == nil {
		t.Fatal("accepted an unrelated bash launcher")
	}
}
