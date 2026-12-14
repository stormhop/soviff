package store

import (
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestSessionAttentionIsIndependent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sessions.db")
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { db.Close() }()
	if err := db.AddProject(model.Project{ID: "p", Path: "/repo", DisplayName: "Test"}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := db.Workspaces("p")
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	ws := workspaces[0].ID
	for _, id := range []string{"a", "b"} {
		if _, _, err := db.CreateThread(model.Thread{ID: id, WorkspaceID: ws, Repo: "/repo"}); err != nil {
			t.Fatal(err)
		}
	}
	change := func(action string) model.Event {
		t.Helper()
		ev, err := db.ChangeThreadAttention("a", action)
		if err != nil || ev.Type != model.EventThreadAttention || ev.ThreadID != "a" {
			t.Fatal(ev, err)
		}
		return ev
	}
	get := func(id string) model.Thread {
		t.Helper()
		snap, err := db.GetThread(id)
		if err != nil {
			t.Fatal(err)
		}
		return snap.Thread
	}
	before := get("a")
	ev := change("unread")
	change("mute")
	if err := db.MarkThreadRead("a", ev.Seq-1); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	a, b := get("a"), get("b")
	if !a.Unread || a.NotificationsMuted == nil || !*a.NotificationsMuted || !a.UpdatedAt.Equal(before.UpdatedAt) || b.Unread || b.NotificationsMuted != nil {
		t.Fatal(a, b)
	}
	if _, _, err := db.UpdateThread("a", func(thread *model.Thread) error { thread.Title = "Updated"; return nil }); err != nil {
		t.Fatal(err)
	}
	if muted, err := db.ThreadNotificationsMuted("a", false); err != nil || !muted {
		t.Fatal(muted, err)
	}
	change("unmute")
	if get("a").NotificationsMuted != nil || !get("a").Unread {
		t.Fatal(get("a"))
	}
	for _, id := range []string{"a", "b"} {
		if _, err := db.RequestApproval(model.Approval{ID: "approval-" + id, ThreadID: id, Kind: "command", Summary: "Test"}); err != nil {
			t.Fatal(err)
		}
	}
	change("read")
	if get("a").Unread || !get("b").Unread {
		t.Fatal(get("a"), get("b"))
	}
	activities, err := db.Activities()
	if err != nil || len(activities) != 2 {
		t.Fatal(activities, err)
	}
	for _, item := range activities {
		if (item.ReadAt != "") != (item.ThreadID == "a") {
			t.Fatal(item)
		}
	}
	if workspace, err := db.Workspace(ws); err != nil || !workspace.IsUnread || workspace.IsMuted {
		t.Fatal(workspace, err)
	}
	if _, err := db.ChangeThreadAttention("missing", "mute"); err == nil {
		t.Fatal("accepted missing chat")
	}
	if _, err := db.ChangeThreadAttention("a", "wrong"); err == nil {
		t.Fatal("accepted unknown action")
	}
}
