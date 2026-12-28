package orchestration

import (
	"context"
	"database/sql"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestReviewRestartsWhenTheWorkspaceChanges(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(Schema); err != nil {
		t.Fatal(err)
	}
	role := model.TeamRole{Provider: "codex", Model: "m"}
	team := &model.Team{ID: "team", Name: "Dev", Version: 1, MaxParallel: 2, Coordinator: role, Implementation: role, Review: &role}
	roles := map[string]string{"owner": "coordinator"}
	fingerprint := "head:index:one"
	var prompts []string
	s := New(db, Host{
		Options:     func() Options { return Options{Enabled: true, Maximum: 3} },
		Team:        func(thread string) (*model.Team, string, string, error) { return team, roles[thread], "ws", nil },
		Fingerprint: func(string) (string, error) { return fingerprint, nil },
		HasContext:  func(string) bool { return true },
		Reusable:    func(string, string, string, string) bool { return true },
		Busy:        func(string) bool { return false },
		Create: func(_ context.Context, _ string, f Flags) (string, string, error) {
			roles[f["role"]] = f["role"]
			return f["role"], "ws", nil
		},
		Launch: func(_ context.Context, thread, prompt string) error {
			if thread == "review" {
				prompts = append(prompts, prompt)
			}
			return nil
		},
		Deliver:   func(string, string, bool) error { return nil },
		Delivered: func(string, string) bool { return true },
	})
	if _, err = s.BeginTeamRun("owner", "Build export"); err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "Export", "task-title": "Export", "role": "implementation"}); err != nil {
		t.Fatal(err)
	}
	last := func(role string) Record {
		t.Helper()
		row, err := one(db, "SELECT d.id,d.status,d.taskId,td.verdict FROM orch_dispatches d JOIN orch_team_dispatches td ON td.dispatchId=d.id WHERE td.role=? ORDER BY d.rowid DESC LIMIT 1", role)
		if err != nil {
			t.Fatal(err)
		}
		return row
	}
	finish := func(role, result string) error {
		return s.FinishTeamWorker(t.Context(), role, "Report\nSOVIFF_RESULT "+last(role).str("id")+" "+result)
	}
	waiting := func() (yes bool) {
		t.Helper()
		if err := db.QueryRow("SELECT " + NeedsDecision("'owner'")).Scan(&yes); err != nil {
			t.Fatal(err)
		}
		return yes
	}
	if err = finish("implementation", "succeeded"); err != nil {
		t.Fatal(err)
	}
	first := last("review").str("id")
	fingerprint = "head:index:two"
	if err = finish("review", "approved"); err != nil {
		t.Fatal(err)
	}
	second := last("review")
	if second.str("id") == first || second.str("status") != "running" || len(prompts) != 2 || !strings.Contains(prompts[1], "The workspace changed while you were reviewing") {
		t.Fatalf("review did not restart: %v, %q", second, prompts)
	}
	if waiting() {
		t.Fatal("a restarted review asks for a decision")
	}
	fingerprint = "newhead:newindex:two"
	if err = finish("review", "changes_requested"); err != nil {
		t.Fatalf("a commit without edits rejected the review: %v", err)
	}
	if last("review").str("verdict") != "changes_requested" || !waiting() {
		t.Fatal("requested changes do not ask for a decision")
	}
	if err = s.TeamAction(t.Context(), "owner", last("review").str("id"), "fix"); err != nil {
		t.Fatal(err)
	}
	if waiting() {
		t.Fatal("a handled review still asks for a decision")
	}
	if err = finish("implementation", "succeeded"); err != nil {
		t.Fatal(err)
	}
	for range maxReviewRechecks {
		fingerprint += "x"
		if err = finish("review", "approved"); err != nil {
			t.Fatal(err)
		}
	}
	fingerprint += "x"
	if err = finish("review", "approved"); err == nil {
		t.Fatal("the review restarts forever")
	}
	if status := last("review").str("status"); status != "running" {
		t.Fatalf("a rejected report left the review %s", status)
	}
	s.WorkerEvent("review", "errored", err.Error())
	if !waiting() {
		t.Fatal("an interrupted review does not ask for a decision")
	}
}
