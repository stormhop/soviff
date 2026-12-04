package api

import (
	"os"
	"path/filepath"
	"testing"
)

func TestParseLocalFilePath(t *testing.T) {
	dir := t.TempDir()
	docDir := filepath.Join(dir, "docs", "with space")
	if err := os.MkdirAll(docDir, 0o755); err != nil {
		t.Fatal(err)
	}
	docFile := filepath.Join(docDir, "security-runtime.md")
	if err := os.WriteFile(docFile, []byte("# Security\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	got, line, err := parseLocalFilePath(dir, docFile+":88")
	if err != nil {
		t.Fatal(err)
	}
	if got != docFile || line != "88" {
		t.Fatalf("got (%q, %q), want (%q, 88)", got, line, docFile)
	}

	got, line, err = parseLocalFilePath(dir, "docs/with%20space/security-runtime.md#L12")
	if err != nil {
		t.Fatal(err)
	}
	if got != docFile || line != "12" {
		t.Fatalf("got (%q, %q), want (%q, 12)", got, line, docFile)
	}

	got, line, err = parseLocalFilePath("", "file://"+docFile+":42:5")
	if err != nil {
		t.Fatal(err)
	}
	if got != docFile || line != "42" {
		t.Fatalf("got (%q, %q), want (%q, 42)", got, line, docFile)
	}

	if _, _, err := parseLocalFilePath(dir, filepath.Join(dir, "missing.md")); err == nil {
		t.Fatal("expected error for missing file")
	}
}
