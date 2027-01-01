package api

import (
	"context"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestRemoteTargetAndDecision(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	db := h.DB()
	for _, id := range []string{"a", "b"} {
		root := t.TempDir()
		if err := db.AddProject(model.Project{ID: id, Path: root, DisplayName: id}); err != nil {
			t.Fatal(err)
		}
		ws, err := db.Workspaces(id)
		if err != nil || len(ws) != 1 {
			t.Fatal(err)
		}
		if _, _, err := db.CreateThread(model.Thread{ID: id, WorkspaceID: ws[0].ID, Repo: root, Provider: "test", Status: model.ThreadIdle}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := db.StartTurn(model.Turn{ID: "turn-" + id, ThreadID: id}, model.Item{}, "test", "", model.TurnSettings{Mode: "ask"}); err != nil {
			t.Fatal(err)
		}
		if _, err := db.RequestApproval(model.Approval{ID: "ask-" + id, ThreadID: id, TurnID: "turn-" + id, Kind: "command", Command: "git status", Options: []string{"allow", "deny", "always"}}); err != nil {
			t.Fatal(err)
		}
	}
	project, err := db.ReaderProject(t.Context(), "a")
	if err != nil || len(project.Chats) != 1 {
		t.Fatal(err)
	}
	chat := project.Chats[0]
	cmd := remote.Command{Workspace: chat.Workspace, Branch: chat.Branch, Provider: "test", Thread: "a", Turn: "turn-a", Approval: "ask-a", Action: "allow", Mode: "ask"}
	attempt := func(project string, c remote.Command, want string) remote.Result {
		t.Helper()
		r := h.ExecuteRemote(t.Context(), project, c)
		if r.State != want {
			t.Fatal(c, r)
		}
		return r
	}
	attempt("b", cmd, "stale")
	for _, mutate := range []func(*remote.Command){
		func(c *remote.Command) { c.Thread = "b" },
		func(c *remote.Command) { c.Approval = "ask-b" },
		func(c *remote.Command) { c.Branch = "elsewhere" },
		func(c *remote.Command) { c.Mode = "full-access" },
		func(c *remote.Command) { c.Provider = "other" },
		func(c *remote.Command) { c.Turn = "old" },
		func(c *remote.Command) { c.Workspace = "other" },
	} {
		c := cmd
		mutate(&c)
		attempt("a", c, "stale")
		attempt(store.ApplicationScope, c, "stale")
	}
	task, cancel := context.WithCancel(t.Context())
	defer cancel()
	h.active["a"] = cancel
	stop := cmd
	stop.Action = "stop"
	stop.Turn = "old"
	stop.Approval = ""
	attempt("a", stop, "stale")
	if task.Err() != nil {
		t.Fatal("cancelled a different turn")
	}
	if _, err := h.RespondApproval("ask-a", "deny"); err != nil {
		t.Fatal(err)
	}
	if result := attempt("a", cmd, "stale"); result.Decision != "deny" {
		t.Fatal(result)
	}
	_, approval, err := db.FindApprovalByID("ask-b")
	if err != nil || approval.Status != "pending" {
		t.Fatal("other approval changed")
	}
}

func TestRemoteApplicationTask(t *testing.T) {
	f := newTaskFixture(t)
	created := f.create(f.request(""))
	members := f.members(created.Project.ID)
	if len(members) != 2 {
		t.Fatal("missing members")
	}
	ws := members["orders"]
	member, err := f.h.CreateThread(ThreadCreateRequest{WorkspaceID: ws.ID, Title: "Changes", Provider: "fake"})
	if err != nil {
		t.Fatal(err)
	}
	view, err := f.h.db.ReaderProject(t.Context(), store.ApplicationScope)
	if err != nil || len(view.Chats) != 2 {
		t.Fatal(len(view.Chats), err)
	}
	for _, chat := range view.Chats {
		if chat.Owner != created.Project.ID || chat.ID == member.ID && chat.Repository != "orders" {
			t.Fatal(chat)
		}
		if _, err := f.h.db.ProjectChatStatus(t.Context(), f.orders.ID, chat.ID); err == nil {
			t.Fatal("single project read task chat")
		}
		snap, err := f.h.db.GetThreadState(chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		cmd := remote.Command{Workspace: chat.Workspace, Branch: chat.Branch, Provider: chat.Provider, Action: "send", Mode: snap.Thread.Settings.Mode, Thread: chat.ID}
		if err := f.h.remoteTarget(t.Context(), store.ApplicationScope, cmd, snap); err != nil {
			t.Fatal(err)
		}
		if err := f.h.remoteTarget(t.Context(), f.orders.ID, cmd, snap); err == nil {
			t.Fatal("single project controlled task chat")
		}
	}
	root, err := f.api.mobileRoot(t.Context(), store.ApplicationScope, ws.ID)
	if err != nil {
		t.Fatal(err)
	}
	root.root.Close()
	if _, err := f.api.mobileRoot(t.Context(), f.orders.ID, ws.ID); err == nil {
		t.Fatal("single project read task files")
	}
	if _, err := f.api.mobileRoot(t.Context(), store.ApplicationScope, created.WorkspaceID); err == nil {
		t.Fatal("shared task is not a repository")
	}
}
