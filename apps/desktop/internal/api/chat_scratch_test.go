package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func postJSON(t *testing.T, handler http.Handler, route string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/"+route, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("%s returned %d: %s", route, rec.Code, rec.Body.String())
	}
	return rec
}

func TestPerChatScratchDirLifecycle(t *testing.T) {
	dir := t.TempDir()
	st := &Store{Dir: dir}
	h := NewHarness(st)
	t.Cleanup(h.Close)
	a := &API{Store: st, Harness: h}

	repo := t.TempDir()
	pRec := postJSON(t, a, "project/add", map[string]any{"path": repo})
	var project model.Project
	if err := json.Unmarshal(pRec.Body.Bytes(), &project); err != nil {
		t.Fatal(err)
	}
	wsList, err := h.DB().Workspaces(project.ID)
	if err != nil || len(wsList) == 0 {
		t.Fatalf("workspaces: %v %v", wsList, err)
	}
	thread, err := h.CreateThread(ThreadCreateRequest{
		WorkspaceID: wsList[0].ID,
		Provider:    "fake",
		Title:       "Scratch test",
	})
	if err != nil {
		t.Fatal(err)
	}

	snap, err := h.GetThread(thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := h.sessionConfigFor(snap.Thread, Provider{ID: "fake", Name: "Fake", Kind: "fake", Binary: testcli.Placeholder()})
	if err != nil {
		t.Fatal(err)
	}
	expected := chatScratchDir(dir, thread.ID)
	if cfg.ScratchDir != expected {
		t.Fatalf("ScratchDir = %q, want %q", cfg.ScratchDir, expected)
	}
	if !slices.Contains(cfg.Env, chatScratchEnvVar+"="+expected) {
		t.Fatalf("expected %s=%s in env", chatScratchEnvVar, expected)
	}
	info, err := os.Stat(expected)
	if err != nil || !info.IsDir() {
		t.Fatalf("scratch dir missing: %v", err)
	}

	orphan := filepath.Join(chatScratchRoot(dir), strings.Repeat("a", 32))
	if err := os.MkdirAll(orphan, 0o700); err != nil {
		t.Fatal(err)
	}
	cleanupOrphanedChatScratch(dir, map[string]bool{thread.ID: true})
	if _, err := os.Stat(orphan); !os.IsNotExist(err) {
		t.Fatalf("expected orphan scratch dir to be removed, err=%v", err)
	}
	if _, err := os.Stat(expected); err != nil {
		t.Fatalf("expected active scratch dir to remain, err=%v", err)
	}

	if err := h.DeleteThread(thread.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(expected); !os.IsNotExist(err) {
		t.Fatalf("expected scratch dir to be deleted with thread, err=%v", err)
	}
}
