package api

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSessionRegistersOriginalLinkedCheckout(t *testing.T) {
	r := repo(t)
	linked := filepath.Join(t.TempDir(), "feature")
	run(t, r, "worktree", "add", "-b", "feature", "--", linked, "main")
	dir := filepath.Join(linked, "docs")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	w, err := h.originalSessionWorkspace(dir)
	if err != nil {
		t.Fatal(err)
	}
	real, err := filepath.EvalSymlinks(linked)
	if err != nil {
		t.Fatal(err)
	}
	if w.Path != real || w.Kind != "worktree" || w.Branch != "feature" || w.IsMain {
		t.Fatal(w)
	}
	again, err := h.originalSessionWorkspace(linked)
	if err != nil || again.ID != w.ID {
		t.Fatal(again, err)
	}
	projects, err := h.db.Projects()
	if err != nil || len(projects) != 1 || projects[0].ID != w.ProjectID {
		t.Fatal(projects, err)
	}
	mainWorkspace, err := h.originalSessionWorkspace(r)
	if err != nil || mainWorkspace.ID == w.ID || mainWorkspace.ProjectID != w.ProjectID || !mainWorkspace.IsMain {
		t.Fatal(mainWorkspace, err)
	}
	if _, err := h.originalSessionWorkspace(filepath.Join(linked, "missing")); err == nil {
		t.Fatal("missing directory produced a workspace")
	}
}
