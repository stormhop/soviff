package api

import (
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestFoundWorktreesStayHiddenUntilShown(t *testing.T) {
	root, err := Root(repo(t))
	if err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h}
	call := func(route string, req Request) any {
		t.Helper()
		value, err := a.workspaceRoute(route, req)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	add := Request{}
	add.Path = root
	project := call("project/add", add).(model.Project)
	before := call("projects/revision", Request{})
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	first, second := filepath.Join(base, "first"), filepath.Join(base, "second")
	run(t, root, "worktree", "add", "-b", "one", first)
	run(t, root, "worktree", "add", "-b", "temporary", filepath.Join(root, ".claude", "worktrees", "agent-1"))
	if call("projects/revision", Request{}) == before {
		t.Fatal("a new worktree did not change the catalog revision")
	}
	check := func(workspaces int, want ...model.FoundWorktree) {
		t.Helper()
		rows, err := h.workspaceList("")
		if err != nil || len(rows) != workspaces {
			t.Fatalf("workspaces = %+v, %v", rows, err)
		}
		p, err := h.db.Project(project.ID)
		if err != nil || len(p.FoundWorktrees) != len(want) {
			t.Fatalf("found = %+v, %v", p.FoundWorktrees, err)
		}
		for i := range want {
			if p.FoundWorktrees[i] != want[i] {
				t.Fatalf("found = %+v", p.FoundWorktrees)
			}
		}
	}
	check(1, model.FoundWorktree{Path: first, Branch: "one"})
	call("project/worktrees", Request{ID: project.ID, Action: "hide"})
	run(t, root, "worktree", "add", "--detach", second)
	check(1, model.FoundWorktree{Path: first, Branch: "one", Hidden: true}, model.FoundWorktree{Path: second})
	call("project/worktrees", Request{ID: project.ID, Action: "review"})
	check(1, model.FoundWorktree{Path: first, Branch: "one"}, model.FoundWorktree{Path: second})

	shown := call("project/worktrees", Request{ID: project.ID, Action: "show", WorktreePaths: []string{second}}).([]model.Workspace)
	if len(shown) != 1 || shown[0].Path != second || shown[0].DisplayName != "second" || !shown[0].PreserveBranchOnDelete || shown[0].SetupState != "ready" {
		t.Fatalf("shown = %+v", shown)
	}
	check(2, model.FoundWorktree{Path: first, Branch: "one"})
	for _, path := range []string{root, second, filepath.Join(base, "missing")} {
		if _, err := a.workspaceRoute("project/worktrees", Request{ID: project.ID, Action: "show", WorktreePaths: []string{path}}); err == nil {
			t.Fatalf("showed %s", path)
		}
	}
	run(t, root, "worktree", "remove", first)
	check(2)
}

func TestHiddenWorkspaceReturnsWithItsChats(t *testing.T) {
	root, err := Root(repo(t))
	if err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h}
	call := func(route string, req Request) any {
		t.Helper()
		value, err := a.workspaceRoute(route, req)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	add := Request{}
	add.Path = root
	project := call("project/add", add).(model.Project)
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(base, "side")
	run(t, root, "worktree", "add", "-b", "side", path)
	if _, err := h.workspaceList(""); err != nil {
		t.Fatal(err)
	}
	show := Request{ID: project.ID, Action: "show", WorktreePaths: []string{path}}
	w := call("project/worktrees", show).([]model.Workspace)[0]
	if _, err := h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.DisplayName = "Renamed"; return nil }); err != nil {
		t.Fatal(err)
	}
	chat, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: w.ID, Title: "Keep me"})
	if err != nil {
		t.Fatal(err)
	}
	main, err := h.db.WorkspaceAtPath(root)
	if err != nil {
		t.Fatal(err)
	}
	hide := Request{IDs: []string{w.ID}}
	refused := func(why string, req Request) {
		t.Helper()
		if _, err := a.workspaceRoute("workspace/hide", req); err == nil {
			t.Fatalf("hid %s", why)
		}
	}
	refused("the main folder", Request{IDs: []string{w.ID, main.ID}})
	h.mu.Lock()
	h.activeWorkspaces["busy"] = path
	h.mu.Unlock()
	refused("a workspace with a running agent", hide)
	h.mu.Lock()
	delete(h.activeWorkspaces, "busy")
	h.mu.Unlock()
	h.dirtyEditors.Store("window", []string{w.ID})
	refused("unsaved files", hide)
	h.dirtyEditors.Delete("window")

	chats := func() int {
		t.Helper()
		list, err := h.db.ListThreads("", true)
		if err != nil {
			t.Fatal(err)
		}
		return len(list.Threads)
	}
	call("workspace/hide", hide)
	rows, err := h.workspaceList("")
	if err != nil || len(rows) != 1 || chats() != 0 || directoryUnavailable(path) {
		t.Fatalf("after hiding: %+v chats=%d %v", rows, chats(), err)
	}
	p, err := h.db.Project(project.ID)
	if err != nil || len(p.FoundWorktrees) != 1 || p.FoundWorktrees[0] != (model.FoundWorktree{Path: path, Branch: "side", Hidden: true}) {
		t.Fatalf("found = %+v, %v", p.FoundWorktrees, err)
	}
	if _, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: w.ID}); err == nil {
		t.Fatal("created a chat in a hidden workspace")
	}
	back := call("project/worktrees", show).([]model.Workspace)
	if len(back) != 1 || back[0].ID != w.ID || back[0].DisplayName != "Renamed" || back[0].HiddenAt != nil || chats() != 1 {
		t.Fatalf("shown = %+v chats=%d", back, chats())
	}

	call("workspace/hide", hide)
	run(t, root, "worktree", "remove", path)
	if _, err := h.workspaceList(""); err != nil {
		t.Fatal(err)
	}
	snapshot, err := h.db.GetThread(chat.ID)
	if err != nil || !snapshot.Thread.Archived || snapshot.Thread.WorkspaceID != "" {
		t.Fatalf("chat of a deleted hidden worktree = %+v, %v", snapshot.Thread, err)
	}
}
