package state

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStoreIgnoresManagedWorktreesInPreferences(t *testing.T) {
	dir := t.TempDir()
	s := &Store{Dir: dir}
	mainRepo := filepath.Join(dir, "repo-main")
	worktree := filepath.Join(dir, "worktrees", "abc123", "thread-1")
	if err := os.MkdirAll(mainRepo, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(worktree, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := s.Remember(mainRepo); err != nil {
		t.Fatal(err)
	}
	if err := s.Remember(worktree); err != nil {
		t.Fatal(err)
	}
	prefs := s.Preferences()
	if prefs.Repo != mainRepo {
		t.Fatalf("expected repo %q, got %q", mainRepo, prefs.Repo)
	}
	if len(prefs.Recent) != 1 || prefs.Recent[0] != mainRepo {
		t.Fatalf("unexpected recent list: %+v", prefs.Recent)
	}

	if err := os.WriteFile(filepath.Join(dir, "preferences.json"), []byte(`{"repo":"`+filepath.ToSlash(worktree)+`","recent":["`+filepath.ToSlash(worktree)+`","`+filepath.ToSlash(mainRepo)+`"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	healed := s.Preferences()
	if healed.Repo != filepath.ToSlash(mainRepo) {
		t.Fatalf("expected healed repo %q, got %q", filepath.ToSlash(mainRepo), healed.Repo)
	}
	if len(healed.Recent) != 1 || healed.Recent[0] != filepath.ToSlash(mainRepo) {
		t.Fatalf("expected managed worktree stripped from recent, got %+v", healed.Recent)
	}
}
