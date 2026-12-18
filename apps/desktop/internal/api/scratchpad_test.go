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
	"github.com/stormhop/soviff/apps/desktop/internal/store"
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
	cfg, err := h.sessionConfigFor(snap.Thread, Provider{ID: "fake", Name: "Fake", Kind: "fake", Binary: "/bin/sh"})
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

	scratchRec := postJSON(t, a, "chat/scratch", map[string]any{"threadId": thread.ID})
	var scratchRes chatScratchResult
	if err := json.Unmarshal(scratchRec.Body.Bytes(), &scratchRes); err != nil {
		t.Fatal(err)
	}
	if scratchRes.Path != expected {
		t.Fatalf("chat/scratch path = %q, want %q", scratchRes.Path, expected)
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

func TestScratchpadWorkspaceHiddenFromCatalogAndFunctional(t *testing.T) {
	dir := t.TempDir()
	st := &Store{Dir: dir}
	h := NewHarness(st)
	t.Cleanup(h.Close)
	a := &API{Store: st, Harness: h}

	openRec := postJSON(t, a, "scratchpad/open", map[string]any{})
	var ws model.Workspace
	if err := json.Unmarshal(openRec.Body.Bytes(), &ws); err != nil {
		t.Fatal(err)
	}
	if ws.ID != store.ScratchpadWorkspaceID || ws.Kind != "folder" {
		t.Fatalf("unexpected scratchpad workspace: %+v", ws)
	}
	if info, err := os.Stat(ws.Path); err != nil || !info.IsDir() {
		t.Fatalf("scratchpad directory missing: %v", err)
	}

	projects, err := h.DB().Projects()
	if err != nil {
		t.Fatal(err)
	}
	if len(projects) != 0 {
		t.Fatalf("expected scratchpad to be hidden from Projects(), got %+v", projects)
	}
	allWorkspaces, err := h.DB().Workspaces("")
	if err != nil {
		t.Fatal(err)
	}
	if len(allWorkspaces) != 0 {
		t.Fatalf("expected scratchpad to be hidden from Workspaces(\"\"), got %+v", allWorkspaces)
	}

	note1Rec := postJSON(t, a, "scratchpad/note/create", map[string]any{})
	var note1 scratchpadNoteResult
	if err := json.Unmarshal(note1Rec.Body.Bytes(), &note1); err != nil {
		t.Fatal(err)
	}
	if note1.Path != "note.md" {
		t.Fatalf("first note = %q, want note.md", note1.Path)
	}

	note2Rec := postJSON(t, a, "scratchpad/note/create", map[string]any{})
	var note2 scratchpadNoteResult
	if err := json.Unmarshal(note2Rec.Body.Bytes(), &note2); err != nil {
		t.Fatal(err)
	}
	if note2.Path != "note-2.md" {
		t.Fatalf("second note = %q, want note-2.md", note2.Path)
	}

	initialRec := postJSON(t, a, "fs/read", map[string]any{
		"workspaceId": ws.ID,
		"path":        note1.Path,
	})
	var initial struct {
		Mtime string `json:"mtime"`
	}
	if err := json.Unmarshal(initialRec.Body.Bytes(), &initial); err != nil {
		t.Fatal(err)
	}
	postJSON(t, a, "fs/write", map[string]any{
		"workspaceId":   ws.ID,
		"path":          note1.Path,
		"content":       "# Hello scratchpad\n",
		"expectedMtime": initial.Mtime,
	})
	readRec := postJSON(t, a, "fs/read", map[string]any{
		"workspaceId": ws.ID,
		"path":        note1.Path,
	})
	if !strings.Contains(readRec.Body.String(), "Hello scratchpad") {
		t.Fatalf("unexpected fs/read body: %s", readRec.Body.String())
	}

	layout := json.RawMessage(`{"root":{"type":"leaf","groupId":"main"},"groups":[{"id":"main","worktreeId":"scratchpad","activeTabId":"t1","tabOrder":["t1"]}],"tabs":[{"id":"t1","worktreeId":"scratchpad","groupId":"main","contentType":"editor","entityId":"note.md","label":"note.md"}],"activeGroupId":"main"}`)
	postJSON(t, a, "workspace/layout/set", map[string]any{
		"workspaceId": ws.ID,
		"layout":      layout,
	})
	paletteTabs, err := h.DB().PaletteTabs()
	if err != nil {
		t.Fatal(err)
	}
	if _, exists := paletteTabs[ws.ID]; exists {
		t.Fatalf("expected scratchpad layout to be hidden from PaletteTabs()")
	}

	thread, err := h.CreateThread(ThreadCreateRequest{
		WorkspaceID: ws.ID,
		Provider:    "fake",
		Title:       "Quick scratch chat",
	})
	if err != nil {
		t.Fatal(err)
	}
	if thread.WorkspaceID != ws.ID {
		t.Fatalf("thread workspaceId = %q, want %q", thread.WorkspaceID, ws.ID)
	}
}
