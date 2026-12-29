package api

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

func mergedWorktree(t *testing.T, h *Harness, p model.Project, name string) model.Workspace {
	t.Helper()
	old := time.Now().UTC().AddDate(0, 0, -45)
	path := filepath.Join(t.TempDir(), name)
	run(t, p.Path, "worktree", "add", "-b", name, path)
	w := workspaces.Checkout(p, model.Thread{Worktree: path, Branch: name, Title: name, CreatedAt: old, UpdatedAt: old})
	w.Review = &model.HostedReview{Provider: "GitHub", Number: 2, State: "Merged"}
	if err := h.db.InsertWorkspace(w); err != nil {
		t.Fatal(err)
	}
	return w
}

func TestDeleteHonorsExplicitChoice(t *testing.T) {
	h, p := stageFourFixture(t)
	w := mergedWorktree(t, h, p, "explicit")
	a := &API{Harness: h, Store: h.store}
	if _, err := a.SetSettings([]byte(`{"alwaysForceDelete":true}`)); err != nil {
		t.Fatal(err)
	}
	write(t, w.Path, "hello.go", "local work\n")
	req := Request{IDs: []string{w.ID}}
	plan, err := h.removalPlan(t.Context(), req, false)
	if err != nil {
		t.Fatal(err)
	}
	req.LossToken = plan.Token
	if _, err = h.removalRoute("workspace/delete", req); err == nil {
		t.Fatal("an ordinary delete removed local changes")
	}
	if got := readText(t, w.Path, "hello.go"); got != "local work\n" {
		t.Fatal(got)
	}
	req.ForceRemoval = true
	if _, err = h.removalRoute("workspace/delete", req); err != nil {
		t.Fatal(err)
	}
}

func TestDeletePreviewTracksContent(t *testing.T) {
	for _, change := range []string{"type", "content", "index"} {
		t.Run(change, func(t *testing.T) {
			h, p := stageFourFixture(t)
			w := mergedWorktree(t, h, p, "preview")
			target := filepath.Join(w.Path, "hello.go")
			if change == "type" {
				if err := os.Remove(target); err != nil {
					t.Fatal(err)
				}
			} else {
				write(t, w.Path, "hello.go", "first\n")
			}
			req := Request{IDs: []string{w.ID}, ForceRemoval: true}
			plan, err := h.removalPlan(t.Context(), req, false)
			if err != nil {
				t.Fatal(err)
			}
			if change == "index" {
				run(t, w.Path, "add", "hello.go")
			} else {
				write(t, w.Path, "hello.go", "other\n")
			}
			req.LossToken = plan.Token
			if _, err = h.removalRoute("workspace/delete", req); err == nil {
				t.Fatal("a stale preview confirmed the deletion")
			}
			if _, err = os.Stat(target); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestCleanupKeepsQueuedMessages(t *testing.T) {
	h, p := stageFourFixture(t)
	w := mergedWorktree(t, h, p, "queued")
	th, _, err := h.db.CreateThread(model.Thread{ID: "paused", Repo: p.Path, WorkspaceID: w.ID, Worktree: w.Path, Status: model.ThreadStopped})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = h.db.EnqueueMessage(model.QueuedMessage{ID: "pending", ThreadID: th.ID, Prompt: "waiting"}); err != nil {
		t.Fatal(err)
	}
	age := func() {
		t.Helper()
		old := time.Now().UTC().AddDate(0, 0, -45)
		if _, err := h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.LastActivityAt = old; return nil }); err != nil {
			t.Fatal(err)
		}
	}
	candidate := func() bool {
		t.Helper()
		plan, err := h.removalPlan(t.Context(), Request{IDs: []string{w.ID}}, false)
		if err != nil {
			t.Fatal(err)
		}
		return plan.Rows[0].Eligible(30, time.Now())
	}
	age()
	if candidate() {
		t.Fatal("a workspace with a queued message can be cleaned up")
	}
	if err = h.UpdateChatQueue(th.ID, "pending", "edited now", nil); err != nil {
		t.Fatal(err)
	}
	if row, err := h.db.Workspace(w.ID); err != nil || time.Since(row.LastActivityAt) > time.Minute {
		t.Fatal(row.LastActivityAt, err)
	}
	if err = h.db.ClearChatQueue(th.ID); err != nil {
		t.Fatal(err)
	}
	if candidate() {
		t.Fatal("editing the queue did not count as activity")
	}
	age()
	if !candidate() {
		t.Fatal("an inactive workspace is no longer cleaned up")
	}
}

func TestRemovingProjectCancelsWorkspaceCreation(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	a := &API{Harness: h, Store: st}
	req := Request{}
	req.Path = repo(t)
	result, err := a.workspaceRoute("project/add", req)
	if err != nil {
		t.Fatal(err)
	}
	p := result.(model.Project)
	lock, _ := h.checkoutLocks.LoadOrStore(p.ID, &sync.Mutex{})
	gate := lock.(*sync.Mutex)
	gate.Lock()
	unlock := sync.OnceFunc(gate.Unlock)
	defer unlock()
	value, err := h.creationRoute("workspace/create", Request{ProjectID: p.ID, Name: "late"})
	if err != nil {
		t.Fatal(err)
	}
	w := value.(model.Workspace)
	if _, err = a.workspaceRoute("project/remove", Request{ID: p.ID}); err != nil {
		t.Fatal(err)
	}
	unlock()
	deadline := time.Now().Add(4 * time.Second)
	for {
		if _, busy := h.creationCancels.Load(w.ID); !busy {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("creation did not stop")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err = os.Stat(w.Path); !os.IsNotExist(err) {
		t.Fatal("a checkout was created for a removed project", err)
	}
	if err = h.launchPreparation(p, w, false); err == nil {
		t.Fatal("a removed project accepted a new workspace")
	}
}
