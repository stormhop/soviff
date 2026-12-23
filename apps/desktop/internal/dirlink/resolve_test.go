package dirlink

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveFollowsDirectoryLinks(t *testing.T) {
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(base, "target")
	if err := os.MkdirAll(filepath.Join(target, "nested"), 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(target, "nested", "file.txt")
	if err := os.WriteFile(file, []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	first, second := filepath.Join(base, "first"), filepath.Join(base, "second")
	if err := Create(target, first); err != nil {
		t.Fatal(err)
	}
	if err := Create(first, second); err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]string{
		target: target,
		file:   file,
		first:  target,
		second: target,
		filepath.Join(second, "nested", "file.txt"): file,
	} {
		if got, err := Resolve(path); err != nil || got != want {
			t.Errorf("Resolve(%q) = %q, %v, want %q", path, got, err, want)
		}
	}
	if _, err := Resolve(filepath.Join(second, "missing")); !os.IsNotExist(err) {
		t.Errorf("missing file = %v", err)
	}
	for path, want := range map[string]bool{target: false, file: false, first: true, second: true} {
		info, err := os.Lstat(path)
		if err != nil {
			t.Fatal(err)
		}
		if got := IsLink(path, info); got != want {
			t.Errorf("IsLink(%q) = %v, want %v", path, got, want)
		}
	}
}

func TestResolveStopsAtLinkLoops(t *testing.T) {
	base := t.TempDir()
	first, second := filepath.Join(base, "first"), filepath.Join(base, "second")
	if err := Create(second, first); err != nil {
		t.Fatal(err)
	}
	if err := Create(first, second); err != nil {
		t.Fatal(err)
	}
	if path, err := Resolve(filepath.Join(first, "file")); err == nil {
		t.Fatalf("loop resolved to %q", path)
	}
}
