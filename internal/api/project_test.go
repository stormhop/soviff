package api

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOpenProjectAndConfirmGitInit(t *testing.T) {
	parent := t.TempDir()
	t.Chdir(parent)
	dir := filepath.Join(parent, "new project")
	write(t, dir, "src/file.txt", "local contents\n")
	canonical, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	p, err := openProjectFolder("new project", false)
	if err != nil || !p.NeedsGit || p.Repo != canonical {
		t.Fatalf("Opening a plain folder: %+v, %v", p, err)
	}
	if _, err := os.Stat(filepath.Join(dir, ".git")); !os.IsNotExist(err) {
		t.Fatalf("Unexpected Git metadata before initialization: %v", err)
	}
	p, err = openProjectFolder(dir, true)
	if err != nil || p.NeedsGit || p.Repo != canonical {
		t.Fatalf("Initializing a project: %+v, %v", p, err)
	}
	s, err := Status(Query{Repo: p.Repo, Mode: "working"})
	if err != nil || s.Head != "" || s.Branch != run(t, dir, "symbolic-ref", "--short", "HEAD") || len(s.Files) != 1 {
		t.Fatalf("Fresh project status: %+v, %v", s, err)
	}
	for _, initialize := range []bool{false, true} {
		p, err = openProjectFolder(filepath.Join(dir, "src"), initialize)
		if err != nil || p.NeedsGit || p.Repo != canonical {
			t.Fatalf("Opening an existing project subfolder: %+v, %v", p, err)
		}
	}
}

func TestOpenProjectLeavesInvalidFoldersAlone(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	bare := t.TempDir()
	run(t, bare, "init", "--bare")
	write(t, dir, ".git", "gitdir: missing-metadata\n")
	for _, path := range []string{dir, filepath.Join(dir, ".git"), filepath.Join(dir, "missing"), bare} {
		if _, err := openProjectFolder(path, true); err == nil {
			t.Fatalf("Accepted invalid project %s", path)
		}
	}
	b, err := os.ReadFile(filepath.Join(dir, ".git"))
	if err != nil || string(b) != "gitdir: missing-metadata\n" {
		t.Fatalf("Existing Git metadata was changed: %s, %v", b, err)
	}
}
