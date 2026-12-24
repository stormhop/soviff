package store

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestWorkspaceFailureClearsOnceRead(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.AddProject(model.Project{ID: "p", Path: "/repo", DisplayName: "Test"}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := db.Workspaces("p")
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	ws := workspaces[0].ID
	for _, id := range []string{"broken", "other"} {
		if _, _, err := db.CreateThread(model.Thread{ID: id, WorkspaceID: ws, Repo: "/repo"}); err != nil {
			t.Fatal(err)
		}
	}
	start := func(thread, turn string) {
		t.Helper()
		message := model.Item{ID: "message-" + turn, TurnID: turn, Kind: model.ItemUserMessage, Payload: []byte(`{"text":"Go"}`)}
		if _, _, err := db.StartTurn(model.Turn{ID: turn, ThreadID: thread}, message, "fake", "", model.TurnSettings{}); err != nil {
			t.Fatal(err)
		}
	}
	want := func(status string) {
		t.Helper()
		if w, err := db.Workspace(ws); err != nil || w.Status != status {
			t.Fatalf("status %q, want %q: %v", w.Status, status, err)
		}
	}
	lastSeq := func() (seq uint64) {
		t.Helper()
		if err := db.db.QueryRow("SELECT max(seq) FROM events").Scan(&seq); err != nil {
			t.Fatal(err)
		}
		return seq
	}
	published := func(after uint64) (statuses []string) {
		t.Helper()
		rows, err := db.db.Query("SELECT data_json FROM events WHERE type='workspace.updated' AND seq>? ORDER BY seq", after)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		for rows.Next() {
			var data string
			var w model.Workspace
			if err := rows.Scan(&data); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal([]byte(data), &w); err != nil {
				t.Fatal(err)
			}
			statuses = append(statuses, w.Status)
		}
		return statuses
	}

	start("broken", "first")
	if _, err := db.CompleteTurn("broken", "first", "failed", model.ThreadFailed, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	want("failed")
	start("other", "second")
	want("working")
	if _, err := db.CompleteTurn("other", "second", "completed", model.ThreadCompleted, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	want("failed")

	seq := lastSeq()
	if err := db.MarkThreadRead("broken", seq); err != nil {
		t.Fatal(err)
	}
	want("done")
	if got := published(seq); len(got) != 1 || got[0] != "done" {
		t.Fatalf("reading published %v", got)
	}
	seq = lastSeq()
	if err := db.MarkThreadRead("broken", seq); err != nil {
		t.Fatal(err)
	}
	if got := published(seq); len(got) != 0 {
		t.Fatalf("repeated reading published %v", got)
	}

	for _, step := range []struct{ action, status string }{{"unread", "failed"}, {"read", "done"}} {
		seq = lastSeq()
		if _, err := db.ChangeThreadAttention("broken", step.action); err != nil {
			t.Fatal(err)
		}
		want(step.status)
		if got := published(seq); len(got) == 0 || got[len(got)-1] != step.status {
			t.Fatalf("%s published %v", step.action, got)
		}
	}
	if snap, err := db.GetThread("broken"); err != nil || snap.Thread.Status != model.ThreadFailed {
		t.Fatal(snap.Thread.Status, err)
	}
}
