package store

import (
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"path/filepath"
	"testing"
)

func TestActivityApprovalLifecycleAndBadge(t *testing.T) {
	db, e := Open(filepath.Join(t.TempDir(), "state.db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if e = db.AddProject(model.Project{ID: "p", Path: "/test", DisplayName: "Test"}); e != nil {
		t.Fatal(e)
	}
	ws, e := db.Workspaces("p")
	if e != nil || len(ws) != 1 {
		t.Fatal(ws, e)
	}
	id := ws[0].ID
	_, _, e = db.CreateThread(model.Thread{ID: "agent", WorkspaceID: id, Repo: "/test", Title: "Review"})
	if e != nil {
		t.Fatal(e)
	}
	_, e = db.RequestApproval(model.Approval{ID: "gate", ThreadID: "agent", Kind: "command", Summary: "Inspect branch"})
	if e != nil {
		t.Fatal(e)
	}
	badge := func(want int) {
		t.Helper()
		n, e := db.UnreadActivity()
		if e != nil || n != want {
			t.Fatalf("badge %d want %d: %v", n, want, e)
		}
	}
	badge(1)
	agents, e := db.DashboardAgents()
	if e != nil || len(agents) != 1 || agents[0].ApprovalID != "gate" {
		t.Fatal(agents, e)
	}
	if _, _, e = db.ResolveApproval("gate", "allow"); e != nil {
		t.Fatal(e)
	}
	badge(0)
	for i := 0; i < 2; i++ {
		if e = db.RecordCheckFailure(id, "run/1", "Build", "Failed"); e != nil {
			t.Fatal(e)
		}
	}
	badge(1)
	if e = db.ChangeActivity("visit", nil, id); e != nil {
		t.Fatal(e)
	}
	badge(0)
	rows, e := db.Activities()
	if e != nil || len(rows) != 2 || rows[1].ResolvedAt == "" {
		t.Fatal(rows, e)
	}
}
