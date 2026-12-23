package api

import (
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRemovalLifecycle(t *testing.T) {
	h, p := stageFourFixture(t)
	makeTree := func(name, parent string) model.Workspace {
		path := filepath.Join(t.TempDir(), name)
		run(t, p.Path, "worktree", "add", "-b", name, path)
		w := workspaces.Checkout(p, model.Thread{Worktree: path, Branch: name, Title: name})
		w.ParentID = parent
		if err := h.db.InsertWorkspace(w); err != nil {
			t.Fatal(err)
		}
		return w
	}
	preview := func(ids []string, children bool) (Request, removalPlan) {
		req := Request{IDs: ids, WithChildren: children}
		value, err := h.removalRoute("workspace/delete/preview", req)
		if err != nil {
			t.Fatal(err)
		}
		plan := value.(removalPlan)
		req.LossToken = plan.Token
		return req, plan
	}
	w := makeTree("losses", "")
	run(t, w.Path, "commit", "--allow-empty", "-m", "unmerged")
	write(t, w.Path, ".gitignore", "private\n")
	write(t, w.Path, "private", "local secret")
	req, plan := preview([]string{w.ID}, false)
	row := plan.Rows[0]
	if row.Ahead != 1 || len(row.Changes) != 1 || len(row.Ignored) != 1 || row.Unknown != "" {
		t.Fatal(row)
	}
	if _, err := h.removalRoute("workspace/delete", req); err == nil {
		t.Fatal("dirty checkout removed")
	}
	req, _ = preview(req.IDs, false)
	req.ForceRemoval = true
	value, err := h.removalRoute("workspace/delete", req)
	if err != nil {
		t.Fatal(err)
	}
	branches := value.(map[string]any)["branches"].([]string)
	if len(branches) != 1 || branches[0] != w.Branch {
		t.Fatal(branches)
	}
	run(t, p.Path, "rev-parse", "--verify", "refs/heads/"+w.Branch)
	if _, err = os.Stat(w.Path); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	w = makeTree("archive-test", "")
	write(t, p.Path, "soviff.yaml", "scripts: {archive: 'touch ../ran; exit 1'}\n")
	req, plan = preview([]string{w.ID}, false)
	row = plan.Rows[0]
	if row.ArchiveScript != "touch ../ran; exit 1" || row.ArchiveTrusted || row.ArchiveHash != workspaces.ArchiveHash(row.ArchiveScript) || row.ArchiveFile != "soviff.yaml" {
		t.Fatal(row)
	}
	if _, err = h.removalRoute("workspace/archive", req); err == nil || !strings.Contains(err.Error(), workspaces.ErrArchiveUntrusted.Error()) {
		t.Fatal("untrusted script accepted", err)
	}
	if _, err = os.Stat(filepath.Join(filepath.Dir(w.Path), "ran")); !os.IsNotExist(err) {
		t.Fatal("untrusted script ran", err)
	}
	req.ArchiveHashes = []string{workspaces.ArchiveHash("other")}
	if _, err = h.removalRoute("workspace/archive", req); err == nil || !strings.Contains(err.Error(), workspaces.ErrArchiveUntrusted.Error()) {
		t.Fatal("script approved by a different hash", err)
	}
	req.ArchiveHashes = []string{row.ArchiveHash}
	if _, err = h.removalRoute("workspace/archive", req); err == nil || !strings.Contains(err.Error(), "Archive script failed") {
		t.Fatal("failed script ignored", err)
	}
	if _, err = os.Stat(filepath.Join(filepath.Dir(w.Path), "ran")); err != nil {
		t.Fatal("approved script did not run", err)
	}
	if _, err = os.Stat(w.Path); err != nil {
		t.Fatal(err)
	}
	if project, _ := h.db.Project(p.ID); project.TrustedArchiveHash != "" {
		t.Fatal("trust saved without consent")
	}
	write(t, p.Path, "soviff.yaml", "scripts: {archive: 'test -f hello.go'}\n")
	if _, err = h.removalRoute("workspace/archive", req); err == nil || !strings.Contains(err.Error(), "Review the deletion preview again") {
		t.Fatal("changed script ran with a stale approval", err)
	}
	req, _ = preview([]string{w.ID}, false)
	req.ArchiveHashes = []string{workspaces.ArchiveHash("touch ../ran; exit 1")}
	if _, err = h.removalRoute("workspace/archive", req); err == nil || !strings.Contains(err.Error(), workspaces.ErrArchiveUntrusted.Error()) {
		t.Fatal("changed script ran with an old approval", err)
	}
	req, plan = preview([]string{w.ID}, false)
	req.ArchiveHashes = []string{plan.Rows[0].ArchiveHash}
	req.TrustArchive = true
	if _, err = h.removalRoute("workspace/archive", req); err != nil {
		t.Fatal(err)
	}
	if project, _ := h.db.Project(p.ID); project.TrustedArchiveHash != plan.Rows[0].ArchiveHash {
		t.Fatal("trust not saved", project.TrustedArchiveHash)
	}
	if _, err = h.removalRoute("workspace/restore", Request{ID: w.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(w.Path, "hello.go")); err != nil {
		t.Fatal(err)
	}
	primary := workspaces.Checkout(p, model.Thread{})
	chat, _, err := h.db.CreateThread(model.Thread{ID: "archive-history", Repo: p.Path, WorkspaceID: w.ID, Title: "History", Worktree: w.Path})
	if err != nil {
		t.Fatal(err)
	}
	write(t, p.Path, "soviff.yaml", "scripts: {archive: 'touch ../skipped; exit 1'}\n")
	req, _ = preview([]string{w.ID}, false)
	req.SkipUntrusted = true
	if _, err = h.removalRoute("workspace/archive", req); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(filepath.Dir(w.Path), "skipped")); !os.IsNotExist(err) {
		t.Fatal("skipped script ran", err)
	}
	history, err := h.db.SearchChatsInScope(primary.ID, "project", "")
	if err != nil || len(history) != 1 || history[0].ID != chat.ID || history[0].WorkspaceID != w.ID {
		t.Fatal(history, err)
	}
	req, _ = preview([]string{w.ID}, false)
	if _, err = h.removalRoute("workspace/delete", req); err != nil {
		t.Fatal(err)
	}
	snapshot, err := h.db.GetThread(chat.ID)
	if err != nil || !snapshot.Thread.Archived {
		t.Fatal(snapshot.Thread, err)
	}
	history, err = h.db.SearchChatsInScope(primary.ID, "project", "")
	if err != nil || len(history) != 1 || history[0].ID != chat.ID || history[0].Folder != w.Path || history[0].WorkspaceID != "" {
		t.Fatal(history, err)
	}
	private := makeTree("delete-chats", "")
	_, _, err = h.db.CreateThread(model.Thread{ID: "deleted-chat", Repo: p.Path, WorkspaceID: private.ID, Worktree: private.Path})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = (&API{Harness: h}).SetSettings([]byte(`{"deleteWorkspaceChats":true}`)); err != nil {
		t.Fatal(err)
	}
	req, _ = preview([]string{private.ID}, false)
	if _, err = h.removalRoute("workspace/delete", req); err != nil {
		t.Fatal(err)
	}
	if _, err = h.db.GetThread("deleted-chat"); err == nil {
		t.Fatal("chat still exists")
	}
	for _, cascade := range []bool{false, true} {
		name := "keep"
		if cascade {
			name = "cascade"
		}
		parent := makeTree(name, "")
		child := makeTree(name+"-child", parent.ID)
		req, plan = preview([]string{parent.ID}, cascade)
		if len(plan.Rows[len(plan.Rows)-1].Children) != 1 {
			t.Fatal(plan)
		}
		if _, err = h.removalRoute("workspace/delete", req); err != nil {
			t.Fatal(err)
		}
		saved, err := h.db.Workspace(child.ID)
		if cascade && err == nil || !cascade && (err != nil || saved.ParentID != "") {
			t.Fatal(saved, err)
		}
	}
	req, _ = preview([]string{primary.ID}, false)
	for _, route := range []string{"workspace/delete", "workspace/archive"} {
		if _, err = h.removalRoute(route, req); err == nil {
			t.Fatal(route)
		}
	}
}
func TestCleanupRules(t *testing.T) {
	now := time.Now()
	r := workspaces.RemovalPreview{Workspace: model.Workspace{Kind: "worktree", LastActivityAt: now.AddDate(0, 0, -30), Review: &model.HostedReview{State: "MERGED"}}}
	if !r.Eligible(30, now) || r.Eligible(31, now) {
		t.Fatal(r)
	}
	for _, change := range []func(*workspaces.RemovalPreview){
		func(r *workspaces.RemovalPreview) { r.Blockers = []string{"Unsaved editor buffer"} },
		func(r *workspaces.RemovalPreview) { r.Ignored = []string{".env"} },
		func(r *workspaces.RemovalPreview) { r.Workspace.Review = nil },
		func(r *workspaces.RemovalPreview) { r.Unknown = "Git unknown" },
		func(r *workspaces.RemovalPreview) { r.Ahead = 1 },
		func(r *workspaces.RemovalPreview) { r.Children = []string{"child"} },
	} {
		candidate := r
		change(&candidate)
		if candidate.Eligible(7, now) {
			t.Fatal(candidate)
		}
	}
}

func TestCleanupPreviewAndStartup(t *testing.T) {
	h, p := stageFourFixture(t)
	old := time.Now().UTC().AddDate(0, 0, -45)
	makeCandidate := func(name string) model.Workspace {
		path := filepath.Join(t.TempDir(), name)
		run(t, p.Path, "worktree", "add", "-b", name, path)
		w := workspaces.Checkout(p, model.Thread{Worktree: path, Branch: name, Title: name, CreatedAt: old, UpdatedAt: old})
		w.Review = &model.HostedReview{State: "Merged", Number: 1}
		if err := h.db.InsertWorkspace(w); err != nil {
			t.Fatal(err)
		}
		return w
	}
	eligible := makeCandidate("eligible")
	pinned := makeCandidate("pinned")
	if _, err := h.db.UpdateWorkspace(pinned.ID, func(w *model.Workspace) error { w.IsPinned = true; return nil }); err != nil {
		t.Fatal(err)
	}
	blocked := makeCandidate("local-files")
	write(t, blocked.Path, "notes", "local")
	listed, err := h.removalRoute("workspace/cleanup/list", Request{})
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]bool{}
	for _, row := range listed.(removalPlan).Rows {
		ids[row.Workspace.ID] = true
	}
	if len(ids) != 3 || !ids[eligible.ID] || !ids[pinned.ID] || !ids[blocked.ID] {
		t.Fatal(ids)
	}
	result, err := h.removalRoute("workspace/cleanup/preview", Request{})
	if err != nil {
		t.Fatal(err)
	}
	rows := result.(removalPlan).Rows
	if len(rows) != 1 || rows[0].Workspace.ID != eligible.ID {
		t.Fatal(rows)
	}
	if _, err = (&API{Harness: h}).SetSettings([]byte(`{"autoCleanup":true}`)); err != nil {
		t.Fatal(err)
	}
	h.Close()
	reopened := NewHarness(h.store)
	defer reopened.Close()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if _, err = reopened.db.Workspace(eligible.ID); err != nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if _, err = os.Stat(eligible.Path); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	for _, w := range []model.Workspace{pinned, blocked} {
		if _, err = os.Stat(w.Path); err != nil {
			t.Fatal(err)
		}
	}
}

func TestWorkspaceOpenedPreservesLastActivityAndForceDeletesMissingWorktree(t *testing.T) {
	h, p := stageFourFixture(t)
	old := time.Now().UTC().Add(-2 * time.Hour).Truncate(time.Second)
	path := filepath.Join(t.TempDir(), "missing-tree")
	run(t, p.Path, "worktree", "add", "-b", "missing-tree", path)
	w := workspaces.Checkout(p, model.Thread{Worktree: path, Branch: "missing-tree", Title: "missing-tree", CreatedAt: old, UpdatedAt: old})
	w.LastActivityAt = old
	if err := h.db.InsertWorkspace(w); err != nil {
		t.Fatal(err)
	}
	if _, err := h.removalRoute("workspace/opened", Request{ID: w.ID}); err != nil {
		t.Fatal(err)
	}
	afterOpen, err := h.db.Workspace(w.ID)
	if err != nil {
		t.Fatal(err)
	}
	if afterOpen.LastOpenedAt == nil {
		t.Fatal("expected LastOpenedAt to be recorded")
	}
	if !afterOpen.LastActivityAt.Equal(old) {
		t.Fatalf("workspace/opened overwrote LastActivityAt: got %v, want %v", afterOpen.LastActivityAt, old)
	}
	if err := os.RemoveAll(path); err != nil {
		t.Fatal(err)
	}
	previewVal, err := h.removalRoute("workspace/delete/preview", Request{IDs: []string{w.ID}})
	if err != nil {
		t.Fatal(err)
	}
	plan := previewVal.(removalPlan)
	if len(plan.Rows) != 1 || plan.Rows[0].Unknown == "" {
		t.Fatalf("expected unknown state for missing checkout: %+v", plan)
	}
	if _, err := h.removalRoute("workspace/delete", Request{
		IDs:          []string{w.ID},
		LossToken:    plan.Token,
		ForceRemoval: true,
	}); err != nil {
		t.Fatalf("force delete of missing worktree failed: %v", err)
	}
	if _, err := h.db.Workspace(w.ID); err == nil {
		t.Fatal("expected missing worktree workspace to be removed from DB")
	}
}
