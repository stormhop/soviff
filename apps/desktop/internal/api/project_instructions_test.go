package api

import (
	"os"
	"path/filepath"
	"testing"
)

func TestProjectInstructionsReadAndSaveRootFiles(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "CLAUDE.md", "project instructions\n")
	files, err := readProjectInstructions(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 2 || files[0].Name != "AGENTS.md" || files[0].Exists || !files[1].Exists || files[1].Content != "project instructions\n" {
		t.Fatalf("unexpected instructions: %+v", files)
	}
	saved, err := saveProjectInstruction(dir, "AGENTS.md", "codex instructions\n")
	if err != nil || !saved.Exists || saved.Content != "codex instructions\n" {
		t.Fatalf("save failed: %+v %v", saved, err)
	}
	content, err := os.ReadFile(filepath.Join(dir, "AGENTS.md"))
	if err != nil || string(content) != "codex instructions\n" {
		t.Fatalf("saved content mismatch: %q %v", content, err)
	}
	if _, err = saveProjectInstruction(dir, "../AGENTS.md", "outside"); err == nil {
		t.Fatal("expected outside path to be rejected")
	}
}

func TestProjectInstructionsRejectSymlinks(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	external := filepath.Join(t.TempDir(), "outside.md")
	if err := os.WriteFile(external, []byte("external"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(external, filepath.Join(dir, "AGENTS.md")); err != nil {
		t.Fatal(err)
	}
	if _, err := readProjectInstructions(dir); err == nil {
		t.Fatal("expected symlink to be rejected")
	}
	if _, err := saveProjectInstruction(dir, "AGENTS.md", "replacement"); err == nil {
		t.Fatal("expected symlink update to be rejected")
	}
	content, err := os.ReadFile(external)
	if err != nil || string(content) != "external" {
		t.Fatalf("outside file changed: %q %v", content, err)
	}
}
