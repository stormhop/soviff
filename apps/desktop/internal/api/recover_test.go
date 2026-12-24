package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHandlerPanicDoesNotStopTheApp(t *testing.T) {
	a := &API{WindowAction: func(string) error { panic("broken handler") }}
	r := httptest.NewRequest(http.MethodPost, "/api/window/action", strings.NewReader(`{"action":"close"}`))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	a.ServeHTTP(w, r)
	if w.Code != http.StatusInternalServerError || !strings.Contains(w.Body.String(), "internal error") {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
}

func TestGitStateExplainsMissingFolders(t *testing.T) {
	a := &API{}
	folder := t.TempDir()
	file := filepath.Join(folder, "file")
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]string{
		filepath.Join(folder, "gone"): "Workspace directory is unavailable",
		file:                          "Workspace directory is unavailable",
		folder:                        "This folder is no longer a Git repository",
	} {
		if _, err := a.handleGit(t.Context(), "state", Request{Query: Query{Repo: path}}); err == nil || err.Error() != want {
			t.Fatalf("%s: %v", path, err)
		}
	}
}
