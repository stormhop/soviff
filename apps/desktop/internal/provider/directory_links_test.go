package provider

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/dirlink"
)

func TestWorkspacePathsDoNotFollowLinksOutside(t *testing.T) {
	root, outside := t.TempDir(), t.TempDir()
	for _, dir := range []string{filepath.Join(root, "migrations"), filepath.Join(outside, "nested")} {
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range []string{filepath.Join(root, "migrations", "1.sql"), filepath.Join(outside, "secret"), filepath.Join(outside, "nested", "secret")} {
		if err := os.WriteFile(file, []byte("x"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := dirlink.Create(outside, filepath.Join(root, "escape")); err != nil {
		t.Fatal(err)
	}
	if err := dirlink.Create(filepath.Join(root, "migrations"), filepath.Join(root, "alias")); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"escape", "escape/secret", "escape/new", "escape/nested/secret"} {
		if got, err := AgentPath(root, path); err == nil {
			t.Errorf("AgentPath(%q) = %q", path, got)
		}
		for _, raw := range []string{path, filepath.Join(root, path)} {
			if got := CanonicalWorkspacePath(root, raw); got != "" {
				t.Errorf("CanonicalWorkspacePath(%q) = %q", raw, got)
			}
		}
	}
	if _, err := AgentPath(root, "migrations/1.sql"); err != nil {
		t.Error(err)
	}
	for path, want := range map[string]string{
		"migrations/1.sql": "migrations/1.sql",
		"alias/1.sql":      "migrations/1.sql",
		"alias/new.sql":    "migrations/new.sql",
	} {
		if got := CanonicalWorkspacePath(root, path); got != want {
			t.Errorf("CanonicalWorkspacePath(%q) = %q, want %q", path, got, want)
		}
	}
	linkedRoot := filepath.Join(t.TempDir(), "project")
	if err := dirlink.Create(root, linkedRoot); err != nil {
		t.Fatal(err)
	}
	if got := CanonicalWorkspacePath(linkedRoot, filepath.Join(linkedRoot, "migrations", "1.sql")); got != "migrations/1.sql" {
		t.Errorf("linked project path = %q", got)
	}
}
