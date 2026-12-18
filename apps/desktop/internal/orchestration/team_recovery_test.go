package orchestration

import (
	"context"
	"database/sql"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func recoveryFixture(t *testing.T, review bool) (*Service, string) {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(Schema); err != nil {
		t.Fatal(err)
	}
	team := &model.Team{ID: "team", Name: "Dev", Version: 1, MaxParallel: 3, Implementation: model.TeamRole{Provider: "codex", Model: "m"}}
	if review {
		team.Review = &model.TeamRole{Provider: "codex", Model: "m"}
	}
	s := New(db, Host{
		Team:      func(thread string) (*model.Team, string, string, error) { return team, "coordinator", "ws", nil },
		Options:   func() Options { return Options{Enabled: true, Maximum: 3} },
		Busy:      func(thread string) bool { return false },
		Deliver:   func(string, string, bool) error { return nil },
		Delivered: func(string, string) bool { return true },
	})
	run, err := s.BeginTeamRun("owner", "Build export")
	if err != nil {
		t.Fatal(err)
	}
	return s, run
}

func testTask(t *testing.T, s *Service, run, spec, dep, status string, queued bool) string {
	t.Helper()
	row, err := s.task(run, Flags{"spec": spec, "deps": dep})
	if err != nil {
		t.Fatal(err)
	}
	task := row.str("taskId")
	if _, err = s.db.Exec("UPDATE orch_tasks SET status=? WHERE id=?", status, task); err != nil {
		t.Fatal(err)
	}
	if queued {
		tx, err := s.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		if err = queueTeamTask(tx, run, task, Flags{"role": "implementation", "agent": "codex", "model": "m", "worktree": "ws"}, "Waiting for dependencies or a decision"); err != nil {
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	return task
}

func testDispatch(t *testing.T, s *Service, run, task, id, thread, status, role, reviewOf, verdict string) {
	t.Helper()
	if _, err := s.db.Exec(`INSERT INTO orch_dispatches(id,runId,taskId,threadId,workspaceId,agent,status,keepOpen,retryOf) VALUES(?,?,?,?,'ws','codex',?,0,'')`, id, run, task, thread, status); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO orch_team_dispatches(dispatchId,role,provider,requestedModel,passedModel,effort,reviewOf,verdict,spec,report)
 SELECT ?,?,'codex','m','m','',?,?,spec,? FROM orch_tasks WHERE id=?`, id, role, reviewOf, verdict, id+" evidence", task); err != nil {
		t.Fatal(err)
	}
}

func TestTeamReplaceReviewedContinuation(t *testing.T) {
	s, run := recoveryFixture(t, true)
	old := testTask(t, s, run, "API", "", "ready", false)
	testDispatch(t, s, run, old, "old", "first", "failed", "implementation", "", "")
	third := testTask(t, s, run, "UI", old, "pending", true)
	fourth := testTask(t, s, run, "Documentation", third, "pending", true)
	next := testTask(t, s, run, "API followup", "", "completed", false)
	testDispatch(t, s, run, next, "success", "second", "succeeded", "implementation", "", "")
	if _, err := s.task(run, Flags{"spec": "UI", "deps": next}); err == nil {
		t.Fatal("cloned queued assignment")
	}
	if err := s.ReplaceTeamTask(t.Context(), "owner", "old", "success"); err == nil {
		t.Fatal("unreviewed task accepted")
	}
	review := testTask(t, s, run, "Check API", "", "completed", false)
	testDispatch(t, s, run, review, "approved", "review", "succeeded", "review", "success", "approved")
	if _, err := s.db.Exec("UPDATE orch_tasks SET spec='Legacy UI' WHERE id=?", third); err != nil {
		t.Fatal(err)
	}
	newThird := testTask(t, s, run, "UI", next, "dispatched", false)
	testDispatch(t, s, run, newThird, "current", "third", "running", "implementation", "", "")
	if _, err := s.db.Exec("UPDATE orch_tasks SET spec=spec||' extra review feedback' WHERE id=?", newThird); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("UPDATE orch_tasks SET spec='Legacy docs' WHERE id=?", fourth); err != nil {
		t.Fatal(err)
	}
	newFourth := testTask(t, s, run, "Documentation", newThird, "pending", true)
	if _, err := s.db.Exec("UPDATE orch_tasks SET spec=title WHERE id IN (?,?)", third, fourth); err != nil {
		t.Fatal(err)
	}
	if err := s.ReplaceTeamTask(t.Context(), "other", "old", "success"); err == nil {
		t.Fatal("foreign replacement accepted")
	}
	if err := s.ReplaceTeamTask(t.Context(), "owner", "old", "success"); err != nil {
		t.Fatal(err)
	}
	if err := s.ReplaceTeamTask(t.Context(), "owner", "old", "success"); err == nil {
		t.Fatal("replacement repeated")
	}
	queue, err := s.QueuedTasks("owner")
	if err != nil || len(queue) != 1 || queue[0].str("id") != newFourth {
		t.Fatal(queue, err)
	}
	for _, id := range []string{old, third, fourth} {
		row, e := one(s.db, "SELECT status FROM orch_tasks WHERE id=?", id)
		if e != nil || row.str("status") != "superseded" {
			t.Fatal(id, row, e)
		}
	}
	rows, e := s.Workers("owner")
	if e != nil || rows[0]["superseded"] != true || rows[0].str("status") != "failed" || rows[3].str("status") != "running" {
		t.Fatal(rows, e)
	}
	if _, err = s.db.Exec("UPDATE orch_tasks SET status='completed' WHERE id IN (?,?)", newThird, newFourth); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("DELETE FROM orch_team_queue WHERE taskId=?", newFourth); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("UPDATE orch_dispatches SET status='succeeded' WHERE id='current'"); err != nil {
		t.Fatal(err)
	}
	if _, err = one(s.db, finishedTeam, run); err != nil {
		t.Fatal(err)
	}
}

func TestTeamReplaceRewiresWithoutDuplicatingOrLosingHistory(t *testing.T) {
	s, run := recoveryFixture(t, false)
	old := testTask(t, s, run, "Old", "", "ready", false)
	testDispatch(t, s, run, old, "old", "original", "failed", "implementation", "", "")
	next := testTask(t, s, run, "Replacement", "", "completed", false)
	testDispatch(t, s, run, next, "replacement", "writer", "succeeded", "implementation", "", "")
	child := testTask(t, s, run, "UI", old, "pending", true)
	started := 0
	s.host.Launch = func(_ context.Context, thread, prompt string) error {
		started++
		if thread != "writer" || !strings.Contains(prompt, "UI") || strings.Contains(prompt, "replacement evidence") {
			t.Error(thread, prompt)
		}
		return nil
	}
	if err := s.ReplaceTeamTask(t.Context(), "owner", "old", "replacement"); err != nil {
		t.Fatal(err)
	}
	if started != 1 {
		t.Fatal(started)
	}
	row, err := one(s.db, "SELECT status,deps FROM orch_tasks WHERE id=?", child)
	if err != nil || row.str("status") != "dispatched" || list(row.str("deps"))[0] != next {
		t.Fatal(row, err)
	}
	if p := s.teamContext(run, child, "implementation", "another", "\n=== TASK ===\nImplement"); !strings.Contains(p, "replacement evidence") {
		t.Fatal(p)
	}
}

func TestTeamDeclineNeedsUserClarification(t *testing.T) {
	s, run := recoveryFixture(t, false)
	task := testTask(t, s, run, "Rejected request", "", "ready", false)
	testDispatch(t, s, run, task, "failed", "implementation", "failed", "implementation", "", "")
	if _, err := s.db.Exec("UPDATE orch_team_dispatches SET reason='This content was flagged for possible cybersecurity risk.' WHERE dispatchId='failed'"); err != nil {
		t.Fatal(err)
	}
	if err := s.TeamAction(t.Context(), "owner", "failed", "retry"); err == nil {
		t.Fatal("unmodified retry accepted")
	}
	if _, _, err := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"task": task, "retry-of": "failed"}); err == nil {
		t.Fatal("unmodified CLI retry accepted")
	}
	if err := s.ClarifyTask(t.Context(), "owner", "unknown", "failed", "Write docs"); err == nil {
		t.Fatal("wrong thread accepted")
	}
	launched := ""
	s.host.Launch = func(_ context.Context, thread, prompt string) error {
		if thread != "implementation" {
			t.Error(thread)
		}
		launched = prompt
		return nil
	}
	if err := s.ClarifyTask(t.Context(), "owner", "implementation", "failed", "Write docs"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(launched, "Write docs") || strings.Contains(launched, "Rejected request") {
		t.Fatal(launched)
	}
	rows, err := s.Workers("owner")
	if err != nil || len(rows) != 2 || rows[1].str("taskId") != task || rows[1].str("retryOf") != "failed" {
		t.Fatal(rows, err)
	}
	if err := s.FinishTeamWorker(t.Context(), "implementation", "Updated docs\nSOVIFF_RESULT "+rows[1].str("id")+" succeeded"); err != nil {
		t.Fatal(err)
	}
	if _, err = one(s.db, finishedTeam, run); err != nil {
		t.Fatal(err)
	}
}
