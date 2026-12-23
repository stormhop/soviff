package api

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestWorkspaceSharedFakeAgent(t *testing.T) {
	root := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	req := Request{}
	req.Path = root
	result, err := a.workspaceRoute("project/add", req)
	if err != nil {
		t.Fatal(err)
	}
	p := result.(model.Project)
	if _, err = a.workspaceRoute("project/add", req); err == nil || err.Error() != "Project already added" {
		t.Fatal(err)
	}
	list, err := h.workspaceList(p.ID)
	if err != nil || len(list) != 1 || !list[0].IsMain || list[0].Branch == "" {
		t.Fatal(list, err)
	}
	w := list[0]
	if _, err = a.SetSettings(rawMessage(map[string]any{"turnUndo": false})); err != nil {
		t.Fatal(err)
	}
	if _, err = h.CreateThread(ThreadCreateRequest{}); err == nil {
		t.Fatal("missing workspace accepted")
	}
	bin := filepath.Join(t.TempDir(), "fakeagent.exe")
	if out, err := exec.Command("go", "build", "-o", bin, "../../cmd/fakeagent").CombinedOutput(); err != nil {
		t.Fatal(string(out), err)
	}
	scenario := filepath.Join(t.TempDir(), "scenario.jsonl")
	if err := os.WriteFile(scenario, []byte(`{"op":"file_change","path":"workspace-marker","content":"shared","write":true}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: bin, Scenario: scenario}}}); err != nil {
		t.Fatal(err)
	}
	var ids []string
	for range 2 {
		th, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: w.ID, Provider: "fake"})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, th.ID)
		if _, err = h.SendThread(ThreadSendRequest{ID: th.ID, Repo: p.Path, Prompt: "write"}); err != nil {
			t.Fatal(err)
		}
		snap := waitThread(t, h, th.ID)
		if snap.Thread.Status != model.ThreadCompleted || snap.Thread.WorkspacePath != p.Path || len(snap.Checkpoints) != 0 {
			t.Fatal(snap.Thread, snap.Checkpoints)
		}
		marker := filepath.Join(p.Path, "workspace-marker")
		data, err := os.ReadFile(marker)
		if err != nil || string(data) != "shared" {
			t.Fatal(string(data), err)
		}
		if err = os.Remove(marker); err != nil {
			t.Fatal(err)
		}
	}
	if refs := run(t, root, "for-each-ref", "refs/soviff/checkpoints"); refs != "" {
		t.Fatal(refs)
	}
	for i, status := range []model.ThreadStatus{model.ThreadFailed, model.ThreadWaitingApproval} {
		if _, err = h.db.SetThreadStatus(ids[i], status); err != nil {
			t.Fatal(err)
		}
	}
	list, err = h.workspaceList(p.ID)
	if err != nil || list[0].Status != "needs" {
		t.Fatal(list, err)
	}
	events, err := h.db.Replay(0, "", 1000)
	if err != nil || events[len(events)-1].Type != model.EventWorkspaceUpdated {
		t.Fatal(err, events)
	}
	if err = h.workspaceLifecycle(w.ID, "workspace/sleep"); err != nil {
		t.Fatal(err)
	}
	if _, err = h.CreateThread(ThreadCreateRequest{WorkspaceID: w.ID}); err == nil {
		t.Fatal("opened sleeping workspace")
	}
	if err = h.workspaceLifecycle(w.ID, "workspace/wake"); err != nil {
		t.Fatal(err)
	}
}

func TestWorkspaceCatalogArchiveAndNumstat(t *testing.T) {
	source := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	root, err := Root(source)
	if err != nil {
		t.Fatal(err)
	}
	external := filepath.Join(t.TempDir(), "external")
	run(t, root, "worktree", "add", "-b", "outside", external)
	linked, err := h.createSessionWorktree(h.ctx, root, "abcdef123456", "Managed")
	if err != nil {
		t.Fatal(err)
	}
	chat, _, err := h.db.CreateLegacyThread(model.Thread{ID: "first", Repo: root, Worktree: linked.path, Branch: linked.branch, BaseCommit: linked.base, Title: "Managed"})
	if err != nil {
		t.Fatal(err)
	}
	w, err := h.db.Workspace(chat.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := h.workspaceList(w.ProjectID)
	if err != nil || len(rows) != 2 {
		t.Fatal(rows, err)
	}
	write(t, linked.path, "hello.go", "replacement\n")
	h.refreshNumstat(linked.path)
	w, err = h.db.Workspace(w.ID)
	if err != nil || w.Added != 1 || w.Deleted == 0 {
		t.Fatal(w, err)
	}
	if err := h.workspaceLifecycle(w.ID, "workspace/archive"); err == nil {
		t.Fatal("archived a dirty worktree")
	}
	file, err := os.ReadFile(filepath.Join(root, "hello.go"))
	if err != nil {
		t.Fatal(err)
	}
	write(t, linked.path, "hello.go", string(file))
	if err := h.workspaceLifecycle(w.ID, "workspace/archive"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(linked.path); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if branch := run(t, root, "rev-parse", "--verify", "refs/heads/"+linked.branch); branch == "" {
		t.Fatal("lost branch")
	}
	w, err = h.db.Workspace(w.ID)
	if err != nil || !w.IsArchived || w.ArchivedCheckout.Branch != linked.branch {
		t.Fatal(w, err)
	}
	if _, err = h.db.GetThread(chat.ID); err != nil {
		t.Fatal(err)
	}
}

func TestWorkspaceFolderRemoveAndReopen(t *testing.T) {
	a := &API{Harness: NewHarness(&Store{Dir: t.TempDir()})}
	defer a.Harness.Close()
	req := Request{}
	req.Path = t.TempDir()
	project, err := a.workspaceRoute("project/add", req)
	if err != nil {
		t.Fatal(err)
	}
	p := project.(model.Project)
	ws, err := a.Harness.workspaceList(p.ID)
	if err != nil || len(ws) != 1 || ws[0].Kind != "folder" {
		t.Fatal(ws, err)
	}
	thread, err := a.Harness.CreateThread(ThreadCreateRequest{WorkspaceID: ws[0].ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.workspaceRoute("project/remove", Request{ID: p.ID}); err != nil {
		t.Fatal(err)
	}
	ws, err = a.Harness.workspaceList(p.ID)
	if err != nil || len(ws) != 0 {
		t.Fatal(ws, err)
	}
	if _, err = a.workspaceRoute("project/add", req); err != nil {
		t.Fatal(err)
	}
	snapshot, err := a.Harness.GetThread(thread.ID)
	if err != nil || snapshot.Thread.WorkspacePath != p.Path {
		t.Fatal(snapshot.Thread, err)
	}
}

func TestWorkspacePatchReplacesLinkedItems(t *testing.T) {
	issue := model.WorkspaceAttachment{Provider: "github", Type: "issue", Number: 12}
	w := model.Workspace{LinkedItems: []model.WorkspaceAttachment{
		{Provider: "jira", Type: "task", Identifier: "DEV-4", Title: "Remove me", URL: "https://example.org/DEV-4"},
		issue,
	}}
	if err := applyCatalogPatch([]byte(`{"linkedItems":[{"provider":"github","type":"issue","number":12}]}`), &w, "linkedItems"); err != nil {
		t.Fatal(err)
	}
	if len(w.LinkedItems) != 1 || w.LinkedItems[0] != issue {
		t.Fatalf("unexpected links after removal: %+v", w.LinkedItems)
	}
}
