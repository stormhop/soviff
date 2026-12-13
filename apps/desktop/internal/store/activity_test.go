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
	_, e = db.RequestApproval(model.Approval{ID: "gate", ThreadID: "agent", Kind: "command", Summary: "Inspect branch", Command: "git status"})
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
	if e != nil || len(agents) != 1 || agents[0].ApprovalID != "gate" || agents[0].ApprovalCommand != "git status" || agents[0].Preview != "Inspect branch" {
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

func TestDashboardShowsCurrentCommand(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.AddProject(model.Project{ID: "p", Path: "/test", DisplayName: "Test"}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := db.Workspaces("p")
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	thread, _, err := db.CreateThread(model.Thread{ID: "agent", WorkspaceID: workspaces[0].ID, Repo: "/test"})
	if err != nil {
		t.Fatal(err)
	}
	message := model.Item{ID: "message", Kind: model.ItemUserMessage, Payload: []byte(`{"text":"Run the tests"}`)}
	turn, _, err := db.StartTurn(model.Turn{ID: "turn", ThreadID: thread.ID}, message, "fake", "", model.TurnSettings{})
	if err != nil {
		t.Fatal(err)
	}
	item := model.Item{ID: "command", TurnID: turn.ID, Kind: model.ItemCommand, Payload: []byte(`{"command":"npm test"}`)}
	if _, err := db.StartItem(thread.ID, item); err != nil {
		t.Fatal(err)
	}
	checkPreview := func(kind model.ItemKind, want string) {
		t.Helper()
		rows, err := db.DashboardAgents()
		if err != nil || len(rows) != 1 || rows[0].Preview != want || rows[0].PreviewKind != string(kind) || rows[0].StartedAt == "" {
			t.Fatalf("dashboard preview, want %q: %+v, %v", want, rows, err)
		}
	}
	checkPreview(model.ItemCommand, "npm test")
	item.Status = model.ItemCompleted
	if _, err := db.CompleteItem(thread.ID, item); err != nil {
		t.Fatal(err)
	}
	checkPreview(model.ItemUserMessage, "Run the tests")
	failure := model.Item{ID: "error", TurnID: turn.ID, Kind: model.ItemError, Payload: []byte(`{"message":"Test runner failed"}`)}
	if _, err := db.StartItem(thread.ID, failure); err != nil {
		t.Fatal(err)
	}
	if _, err := db.CompleteTurn(thread.ID, turn.ID, "failed", model.ThreadFailed, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	checkPreview(model.ItemError, "Test runner failed")
	message.ID = "retry"
	if _, _, err := db.StartTurn(model.Turn{ID: "next", ThreadID: thread.ID}, message, "fake", "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	checkPreview(model.ItemUserMessage, "Run the tests")
}

func TestRecoveryResolvesPendingAndStaleActivity(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.AddProject(model.Project{ID: "p", Path: "/test", DisplayName: "Test"}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := db.Workspaces("p")
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	ws := workspaces[0].ID
	for _, kind := range []string{"command", "question"} {
		if _, _, err := db.CreateThread(model.Thread{ID: kind, WorkspaceID: ws, Repo: "/test"}); err != nil {
			t.Fatal(err)
		}
		if _, err := db.RequestApproval(model.Approval{ID: kind, ThreadID: kind, Kind: kind}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.db.Exec("UPDATE approvals SET status='resolved', decision='cancelled', resolved_at=created_at WHERE id='command'"); err != nil {
		t.Fatal(err)
	}
	if err := db.RecordCheckFailure(ws, "ci", "Test", "Failed"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if _, err := db.RecoverRunningThreads(); err != nil {
			t.Fatal(err)
		}
		rows, err := db.Activities()
		if err != nil || len(rows) != 3 {
			t.Fatal(rows, err)
		}
		for _, row := range rows {
			if row.Kind != "checks.failed" && (row.ResolvedAt == "" || row.ReadAt == "") {
				t.Fatalf("unresolved after recovery: %+v", row)
			}
		}
		if count, err := db.UnreadActivity(); err != nil || count != 1 {
			t.Fatal(count, err)
		}
	}
}
