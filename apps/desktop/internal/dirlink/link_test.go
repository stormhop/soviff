package dirlink

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSharedDirectoryLifecycle(t *testing.T) {
	base := t.TempDir()
	source := filepath.Join(base, "Общий каталог")
	dest := filepath.Join(base, "sessions")
	if err := os.Mkdir(source, 0700); err != nil {
		t.Fatal(err)
	}
	if err := Create(source, dest); err != nil {
		t.Fatal(err)
	}
	if target, err := os.Readlink(dest); err != nil || target != source {
		t.Fatal(target, err)
	}
	if err := os.WriteFile(filepath.Join(dest, "keep.txt"), []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := Create(source, dest); err == nil {
		t.Fatal("overwrote a link")
	}
	if err := os.Remove(dest); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(source, "keep.txt")); err != nil || string(data) != "original" {
		t.Fatal(err)
	}
}
