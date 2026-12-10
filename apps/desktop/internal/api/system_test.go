package api

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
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

func TestOpenFileUsesTextEditorWhenConfiguredEditorIsUnavailable(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("macOS file opener")
	}
	dir := t.TempDir()
	file := filepath.Join(dir, "migration.sql")
	if err := os.WriteFile(file, []byte("select 1"), 0600); err != nil {
		t.Fatal(err)
	}
	command := "#!/bin/sh\n[ \"$1\" = -t ] && [ \"$2\" = \"$TEST_FILE\" ]\n"
	if err := os.WriteFile(filepath.Join(dir, "open"), []byte(command), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	t.Setenv("TEST_FILE", file)
	if err := openLocalFile(t.TempDir(), file, "goland"); err != nil {
		t.Fatal(err)
	}
	t.Setenv("TEST_FILE", "")
	if err := openLocalFile(t.TempDir(), file, "goland"); err == nil {
		t.Fatal("failed launch reported success")
	}
}

func TestAppRestartRoute(t *testing.T) {
	store := &Store{Dir: t.TempDir()}
	harness := NewHarness(store)
	defer harness.Close()

	post := func(srv *API) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/app/restart", strings.NewReader(`{}`))
		req.Header.Set("Content-Type", "application/json")
		srv.ServeHTTP(rec, req)
		return rec
	}

	srv := &API{Store: store, Harness: harness}
	rec := post(srv)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"restarted":false`) {
		t.Fatalf("without handler = %d %q", rec.Code, rec.Body.String())
	}

	called := false
	srv.RestartApp = func() error {
		called = true
		return nil
	}
	rec = post(srv)
	if rec.Code != http.StatusOK || !called || !strings.Contains(rec.Body.String(), `"restarted":true`) {
		t.Fatalf("with handler = %d %q called=%v", rec.Code, rec.Body.String(), called)
	}

	srv.RestartApp = func() error {
		return errors.New("restart failed")
	}
	rec = post(srv)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "restart failed") {
		t.Fatalf("with error = %d %q", rec.Code, rec.Body.String())
	}
}
