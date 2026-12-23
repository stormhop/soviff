package api

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestSessionLibraryPagingAndTrashGuards(t *testing.T) {
	home := t.TempDir()
	testcli.SetHome(t, home)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	ctx := context.Background()
	cwd := repo(t)
	path := filepath.Join(home, ".codex", "sessions", "2026", "12", "04", "rollout-library.jsonl")
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	var data strings.Builder
	fmt.Fprintf(&data, `{"timestamp":"2026-12-04T10:00:00Z","type":"session_meta","payload":{"id":"cx-library","cwd":%q}}`+"\n", cwd)
	for i := 0; i < 56; i++ {
		role, kind := "user", "input_text"
		if i%2 == 1 {
			role, kind = "assistant", "output_text"
		}
		fmt.Fprintf(&data, `{"timestamp":"2026-12-04T10:00:%02dZ","type":"response_item","payload":{"type":"message","role":%q,"content":[{"type":%q,"text":"message %d"}]}}`+"\n", i, role, kind, i)
	}
	if err := os.WriteFile(path, []byte(data.String()), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := a.sidebarRoute(ctx, "sessions/agents", Request{Action: "all"}); err != nil {
		t.Fatal(err)
	}
	w, err := h.originalSessionWorkspace(cwd)
	if err != nil {
		t.Fatal(err)
	}
	snap, err := a.importAgentSession(w, path, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, req := range []Request{{Query: Query{Path: path}}, {ID: snap.Thread.ID}} {
		for _, page := range []struct{ offset, start, count int }{{0, 6, 50}, {50, 0, 6}, {100, 0, 0}} {
			req.Action = "latest"
			req.Offset = page.offset
			out, err := a.sidebarRoute(ctx, "sessions/transcript", req)
			if err != nil {
				t.Fatal(err)
			}
			messages := out.([]store.ChatPreviewMessage)
			if len(messages) != page.count {
				t.Fatalf("offset %d: %d messages", page.offset, len(messages))
			}
			for i, m := range messages {
				if m.Text != fmt.Sprintf("message %d", page.start+i) {
					t.Fatal(i, m)
				}
			}
		}
	}
	for _, req := range []Request{{Query: Query{Path: filepath.Join(home, "other.jsonl")}}, {ID: "different", Query: Query{Path: path}}} {
		if _, err := a.sidebarRoute(ctx, "sessions/delete", req); err == nil {
			t.Fatalf("accepted stale or unknown session %+v", req)
		}
	}
	h.mu.Lock()
	h.active[snap.Thread.ID] = func() {}
	h.mu.Unlock()
	_, err = a.sidebarRoute(ctx, "sessions/delete", Request{ID: "cx-library", Query: Query{Path: path}})
	h.mu.Lock()
	delete(h.active, snap.Thread.ID)
	h.mu.Unlock()
	if err == nil || !strings.Contains(err.Error(), "active chat") {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
}

func TestSessionLibraryRestoresOnlyOriginalCheckout(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	r := repo(t)
	linked := filepath.Join(t.TempDir(), "feature")
	run(t, r, "worktree", "add", "-b", "feature", "--", linked, "main")
	w, err := h.originalSessionWorkspace(linked)
	if err != nil {
		t.Fatal(err)
	}
	chat, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: w.ID, Title: "Archived chat"})
	if err != nil {
		t.Fatal(err)
	}
	if err := h.db.RemoveWorkspace(w, false); err != nil {
		t.Fatal(err)
	}
	if _, err := h.RestoreThread(chat.ID); err == nil {
		t.Fatal("restored into the wrong checkout")
	}
	a := &API{Harness: h, Store: h.store}
	result, err := a.sidebarRoute(context.Background(), "sessions/original-workspace", Request{ID: chat.ID})
	if err != nil {
		t.Fatal(err)
	}
	owner := result.(model.Workspace)
	hits, err := h.db.SearchChatsInScope("", "all", "")
	if err != nil || len(hits) != 1 || hits[0].WorkspaceID != owner.ID || !hits[0].Archived {
		t.Fatal(hits, err)
	}
	if _, err := h.RestoreThread(chat.ID); err != nil {
		t.Fatal(err)
	}
	snap, err := h.GetThread(chat.ID)
	if err != nil || snap.Thread.WorkspaceID != owner.ID || snap.Thread.Archived || snap.Thread.WorkspacePath != owner.Path {
		t.Fatal(snap.Thread, err)
	}
}
