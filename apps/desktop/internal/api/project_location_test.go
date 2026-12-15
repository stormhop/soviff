package api

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestProjectFolderRecovery(t *testing.T) {
	for _, kind := range []string{"git", "folder"} {
		t.Run(kind, func(t *testing.T) {
			h := NewHarness(&Store{Dir: t.TempDir()})
			defer h.Close()
			a := &API{Harness: h, Store: h.store}
			add := func(path string) model.Project {
				t.Helper()
				req := Request{}
				req.Path = path
				value, err := a.workspaceRoute("project/add", req)
				if err != nil {
					t.Fatal(err)
				}
				return value.(model.Project)
			}
			revision := func() any {
				t.Helper()
				value, err := a.workspaceRoute("projects/revision", Request{})
				if err != nil {
					t.Fatal(err)
				}
				return value
			}
			path := t.TempDir()
			if kind == "git" {
				path = repo(t)
			}
			p := add(path)
			check := func(missing bool) model.Workspace {
				t.Helper()
				ws, err := h.workspaceList(p.ID)
				if err != nil || len(ws) != 1 || ws[0].PathUnavailable != missing {
					t.Fatal(ws, err)
				}
				saved, err := h.db.Project(p.ID)
				if err != nil || saved.PathUnavailable != missing {
					t.Fatal(saved, err)
				}
				return ws[0]
			}
			w := check(false)
			now := time.Now().UTC()
			chat, err := h.createThread(ThreadCreateRequest{WorkspaceID: w.ID}, &store.ChatImport{
				RemoteID: "original-session", CreatedAt: now, UpdatedAt: now,
				Turns: []store.ImportedTurn{{ID: "turn", PromptID: "prompt", AnswerID: "answer", Prompt: "hello", Answer: "world", Started: now, Ended: now}},
			})
			if err != nil {
				t.Fatal(err)
			}
			layout, err := h.db.WorkspaceLayout(w.ID, json.RawMessage(`{"tabs":[{"id":"chat","contentType":"agent-session","entityId":"`+chat.ID+`"}]}`))
			if err != nil {
				t.Fatal(err)
			}
			stale := Request{WorkspaceID: w.ID, Layout: json.RawMessage(`{"tabs":[]}`), KnownTabIDs: []string{}}
			if _, err := a.workspaceRoute("workspace/layout/set", stale); err != store.ErrLayoutChanged {
				t.Fatal("stale layout could overwrite the imported tab", err)
			}
			if err := h.store.Remember(p.Path); err != nil {
				t.Fatal(err)
			}
			before := revision()
			moved := filepath.Join(filepath.Dir(p.Path), "renamed folder")
			if err := os.Rename(p.Path, moved); err != nil {
				t.Fatal(err)
			}
			if revision() == before {
				t.Fatal("folder loss did not change revision")
			}
			check(true)
			threads, err := h.ListThreads(ThreadsListRequest{Repo: p.Path})
			if err != nil || len(threads.Threads) != 1 {
				t.Fatal(threads, err)
			}
			if _, err := h.SendThread(ThreadSendRequest{ID: chat.ID, Repo: p.Path, Prompt: "blocked"}); err == nil || err.Error() != "Workspace directory is unavailable" {
				t.Fatal(err)
			}
			if _, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: w.ID}); err == nil {
				t.Fatal("created a chat in a missing directory")
			}
			if err := os.Rename(moved, p.Path); err != nil {
				t.Fatal(err)
			}
			check(false)
			if _, err := h.availableWorkspace(w.ID); err != nil {
				t.Fatal(err)
			}
			if err := os.Rename(p.Path, moved); err != nil {
				t.Fatal(err)
			}
			check(true)
			if kind == "git" {
				if _, err := h.locateProject(p.ID, t.TempDir()); err == nil {
					t.Fatal("accepted a non-repository")
				}
			}
			if _, err := h.locateProject(p.ID, moved); err != nil {
				t.Fatal(err)
			}
			current := check(false)
			if current.ID != w.ID || current.Path != moved || h.store.Preferences().Repo != moved {
				t.Fatal(current, h.store.Preferences())
			}
			history, err := h.GetThread(chat.ID)
			if err != nil || history.Thread.Repo != moved || history.Thread.WorkspacePath != moved || history.Thread.RemoteID != "original-session" || len(history.Items) != 2 {
				t.Fatal(history.Thread, err)
			}
			if after, err := h.db.WorkspaceLayout(w.ID, nil); err != nil || !bytes.Equal(layout, after) {
				t.Fatal(string(after), err)
			}
			existing, err := h.originalSessionWorkspace(moved)
			if err != nil || existing.ID != w.ID {
				t.Fatal(existing, err)
			}
			legacy, _, err := h.db.CreateLegacyThread(model.Thread{ID: "legacy", Repo: moved})
			if err != nil || legacy.WorkspaceID != w.ID {
				t.Fatal(legacy, err)
			}
			if err := os.Mkdir(p.Path, 0700); err != nil {
				t.Fatal(err)
			}
			reused := add(p.Path)
			if reused.ID == p.ID || reused.Path != p.Path {
				t.Fatal(reused)
			}
			if err := h.db.RemoveProject(p.ID); err != nil {
				t.Fatal(err)
			}
			if reopened := add(moved); reopened.ID != p.ID {
				t.Fatal(reopened)
			}
		})
	}
}

func TestCatalogExternalWriteAndLocateConflict(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	req := Request{}
	req.Path = t.TempDir()
	first, err := a.workspaceRoute("project/add", req)
	if err != nil {
		t.Fatal(err)
	}
	p := first.(model.Project)
	req.Path = t.TempDir()
	if _, err := a.workspaceRoute("project/add", req); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(p.Path, filepath.Join(t.TempDir(), "moved")); err != nil {
		t.Fatal(err)
	}
	if _, err := h.locateProject(p.ID, req.Path); err == nil {
		t.Fatal("moved into another project")
	}
	if current, err := h.db.Project(p.ID); err != nil || current.Path != p.Path {
		t.Fatal(current, err)
	}
	before, err := a.workspaceRoute("projects/revision", Request{})
	if err != nil {
		t.Fatal(err)
	}
	ext, err := sql.Open("sqlite", filepath.Join(h.store.Dir, "soviff.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer ext.Close()
	if _, err := ext.Exec("UPDATE projects SET data=json_set(data,'$.displayName','External edit') WHERE id=?", p.ID); err != nil {
		t.Fatal(err)
	}
	after, err := a.workspaceRoute("projects/revision", Request{})
	if err != nil || before == after {
		t.Fatal("external write did not change revision", err)
	}
}
