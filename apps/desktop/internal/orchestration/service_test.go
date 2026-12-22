package orchestration

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	_ "modernc.org/sqlite"
)

func TestTeamReviewApprovalGatesDependenciesAndUsesImplementationWorktree(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "team.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(Schema); err != nil {
		t.Fatal(err)
	}
	team := &model.Team{ID: "dev", Version: 2, Name: "Development", Coordinator: model.TeamRole{Provider: "antigravity", Model: "neon"}, Implementation: model.TeamRole{Provider: "codex", Model: "astra", Effort: "high"}, Review: &model.TeamRole{Provider: "claude", Model: "opus", Effort: "high"}, MaxParallel: 2, SeparateWorktrees: true}
	roles := map[string]string{"owner": "coordinator"}
	workspaces := map[string]string{"owner": "base"}
	var created []Flags
	var fingerprintSuffix = "implementation-worktree"
	host := Host{
		Options: func() Options { return Options{Enabled: true, Maximum: 4} },
		Team: func(thread string) (*model.Team, string, string, error) {
			return team, roles[thread], workspaces[thread], nil
		},
		Preflight: func(_ context.Context, caller string, f Flags) error {
			if caller != "owner" || (f["role"] != "implementation" && f["role"] != "review") {
				t.Fatalf("preflight route = %s, %v", caller, f)
			}
			return nil
		},
		Fingerprint: func(workspace string) (string, error) { return "fingerprint-" + fingerprintSuffix, nil },
		Create: func(_ context.Context, _ string, f Flags) (string, string, error) {
			created = append(created, f)
			thread := f["role"] + "-thread"
			workspace := f["worktree"]
			if workspace == "new-child" {
				workspace = "implementation-worktree"
			}
			roles[thread] = f["role"]
			workspaces[thread] = workspace
			return thread, workspace, nil
		},
		Launch:    func(context.Context, string, string) error { return nil },
		Deliver:   func(string, string, bool) error { return nil },
		Delivered: func(string, string) bool { return true },
	}
	s := New(db, host)
	run, err := s.BeginTeamRun("owner", "Export chats")
	if err != nil {
		t.Fatal(err)
	}
	planned, _, err := s.Run(t.Context(), "owner", "orchestration.task-create", Flags{"run": run, "spec": "Export Markdown", "task-title": "Markdown"})
	if err != nil {
		t.Fatal(err)
	}
	implementationTask := planned.(Record).str("taskId")
	dependent, _, err := s.Run(t.Context(), "owner", "orchestration.task-create", Flags{"run": run, "spec": "Run export tests", "task-title": "Tests", "depends-on": `[` + `"` + implementationTask + `"` + `]`})
	if err != nil {
		t.Fatal(err)
	}
	dependentTask := dependent.(Record).str("taskId")
	started, _, err := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"run": run, "task": implementationTask, "role": "implementation"})
	if err != nil {
		t.Fatal(err)
	}
	implDispatch := started.(Record).str("dispatchId")
	workerDone := func(thread, taskID, dispatchID, body string, verdict string) error {
		f := Flags{"type": "worker_done", "body": body, "to": "coordinator", "outcome": "succeeded", "task-id": taskID, "dispatch-id": dispatchID}
		if verdict != "" {
			f["verdict"] = verdict
		}
		_, _, e := s.Run(t.Context(), thread, "orchestration.send", f)
		return e
	}
	if err = workerDone("implementation-thread", implementationTask, implDispatch, "Markdown export implemented", ""); err != nil {
		t.Fatal(err)
	}
	var implementationStatus, dependentStatus string
	if err = db.QueryRow("SELECT status FROM orch_tasks WHERE id=?", implementationTask).Scan(&implementationStatus); err != nil {
		t.Fatal(err)
	}
	if err = db.QueryRow("SELECT status FROM orch_tasks WHERE id=?", dependentTask).Scan(&dependentStatus); err != nil {
		t.Fatal(err)
	}
	if implementationStatus != "blocked" || dependentStatus != "pending" {
		t.Fatalf("statuses before review = %s, %s", implementationStatus, dependentStatus)
	}
	workers, err := s.Workers("owner")
	if err != nil || len(workers) != 2 {
		t.Fatalf("workers = %v, %v", workers, err)
	}
	var review Record
	for _, worker := range workers {
		if worker.str("role") == "review" {
			review = worker
		}
	}
	if review == nil || review.str("workspaceId") != "implementation-worktree" {
		t.Fatalf("review workspace = %v", review)
	}
	if err = workerDone("review-thread", review.str("taskId"), review.str("id"), "Handle empty conversations", "changes_requested"); err != nil {
		t.Fatal(err)
	}
	if err = s.TeamAction(t.Context(), "owner", review.str("id"), "fix"); err != nil {
		t.Fatal(err)
	}
	workers, err = s.Workers("owner")
	if err != nil || len(workers) != 3 {
		t.Fatalf("workers after fixes = %v, %v", workers, err)
	}
	var secondImplementation Record
	for _, worker := range workers {
		if worker.str("role") == "implementation" && worker.str("id") != implDispatch {
			secondImplementation = worker
		}
	}
	if secondImplementation == nil {
		t.Fatalf("implementation retry missing: %v", workers)
	}
	if err = workerDone("implementation-thread", implementationTask, secondImplementation.str("id"), "Empty conversations handled", ""); err != nil {
		t.Fatal(err)
	}
	workers, err = s.Workers("owner")
	if err != nil || len(workers) != 4 {
		t.Fatalf("workers after second implementation = %v, %v", workers, err)
	}
	var secondReview Record
	var supersededReview Record
	for _, worker := range workers {
		if worker.str("role") == "review" {
			if worker.str("id") == review.str("id") {
				supersededReview = worker
			} else {
				secondReview = worker
			}
		}
	}
	if secondReview == nil || supersededReview == nil || supersededReview["superseded"] != true || supersededReview.str("supersededBy") != secondImplementation.str("id") {
		t.Fatalf("review supersession = %v, %v", supersededReview, secondReview)
	}
	fingerprintSuffix = "changed-after-review-start"
	if err = workerDone("review-thread", secondReview.str("taskId"), secondReview.str("id"), "Approved", "approved"); err == nil {
		t.Fatal("accepted a review after the implementation changed")
	}
	fingerprintSuffix = "implementation-worktree"
	if err = workerDone("review-thread", secondReview.str("taskId"), secondReview.str("id"), "Approved", "approved"); err != nil {
		t.Fatal(err)
	}
	if err = db.QueryRow("SELECT status FROM orch_tasks WHERE id=?", implementationTask).Scan(&implementationStatus); err != nil {
		t.Fatal(err)
	}
	if err = db.QueryRow("SELECT status FROM orch_tasks WHERE id=?", dependentTask).Scan(&dependentStatus); err != nil {
		t.Fatal(err)
	}
	if implementationStatus != "completed" || dependentStatus != "ready" {
		t.Fatalf("statuses after review = %s, %s", implementationStatus, dependentStatus)
	}
	if len(created) != 3 || created[0]["role"] != "implementation" || created[1]["role"] != "review" || created[2]["role"] != "review" {
		t.Fatalf("created roles = %#v", created)
	}
}

func TestTeamQueueResumesAfterSlotReleaseAndStopTeamSettlesActiveWorker(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "team-queue.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(Schema); err != nil {
		t.Fatal(err)
	}
	team := &model.Team{ID: "dev", Version: 1, Name: "Development", Coordinator: model.TeamRole{Provider: "antigravity", Model: "neon"}, Implementation: model.TeamRole{Provider: "codex", Model: "astra"}, MaxParallel: 1}
	roles := map[string]string{"owner": "coordinator"}
	workspaces := map[string]string{"owner": "workspace"}
	host := Host{
		Options: func() Options { return Options{Enabled: true, Maximum: 2} },
		Team: func(thread string) (*model.Team, string, string, error) {
			return team, roles[thread], workspaces[thread], nil
		},
		Create: func(_ context.Context, _ string, f Flags) (string, string, error) {
			thread := "worker-" + f["task"]
			roles[thread], workspaces[thread] = f["role"], "workspace"
			return thread, "workspace", nil
		},
		Launch:    func(context.Context, string, string) error { return nil },
		Deliver:   func(string, string, bool) error { return nil },
		Delivered: func(string, string) bool { return true },
		Stop:      func(string) error { return nil },
	}
	s := New(db, host)
	run, err := s.BeginTeamRun("owner", "Export chats")
	if err != nil {
		t.Fatal(err)
	}
	create := func(title string) string {
		result, _, e := s.Run(t.Context(), "owner", "orchestration.task-create", Flags{"run": run, "spec": title, "task-title": title})
		if e != nil {
			t.Fatal(e)
		}
		return result.(Record).str("taskId")
	}
	firstTask, secondTask := create("Markdown"), create("JSON")
	firstStart, _, err := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"run": run, "task": firstTask, "role": "implementation"})
	if err != nil {
		t.Fatal(err)
	}
	queued, _, err := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"run": run, "task": secondTask, "role": "implementation"})
	if err != nil || queued.(Record).str("status") != "queued" {
		t.Fatalf("queued receipt = %v, %v", queued, err)
	}
	queuedTasks, err := s.QueuedTasks("owner")
	if err != nil || len(queuedTasks) != 1 || queuedTasks[0].str("reason") == "" {
		t.Fatalf("queued tasks = %v, %v", queuedTasks, err)
	}
	firstDispatch := firstStart.(Record).str("dispatchId")
	_, _, err = s.Run(t.Context(), "worker-"+firstTask, "orchestration.send", Flags{"type": "worker_done", "body": "Done", "to": "coordinator", "outcome": "succeeded", "task-id": firstTask, "dispatch-id": firstDispatch})
	if err != nil {
		t.Fatal(err)
	}
	workers, err := s.Workers("owner")
	if err != nil || len(workers) != 2 {
		t.Fatalf("workers after queue drain = %v, %v", workers, err)
	}
	var second Record
	for _, worker := range workers {
		if worker.str("taskId") == secondTask {
			second = worker
		}
	}
	if second == nil || second.str("status") != "running" {
		t.Fatalf("second worker = %v", second)
	}
	if err = s.StopTeam(t.Context(), "owner"); err != nil {
		t.Fatal(err)
	}
	var status string
	if err = db.QueryRow("SELECT status FROM orch_dispatches WHERE id=?", second.str("id")).Scan(&status); err != nil || status != "stopped" {
		t.Fatalf("dispatch after StopTeam = %s, %v", status, err)
	}
}

func TestStopTeamCancelsPreflightBeforeWorkerCreation(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "team-cancel.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(Schema); err != nil {
		t.Fatal(err)
	}
	team := &model.Team{ID: "dev", Version: 1, Name: "Development", Coordinator: model.TeamRole{Provider: "antigravity", Model: "neon"}, Implementation: model.TeamRole{Provider: "codex", Model: "astra"}, MaxParallel: 1}
	entered := make(chan struct{})
	var createCount atomic.Int32
	host := Host{
		Options: func() Options { return Options{Enabled: true, Maximum: 2} },
		Team:    func(string) (*model.Team, string, string, error) { return team, "coordinator", "workspace", nil },
		Preflight: func(ctx context.Context, _ string, _ Flags) error {
			close(entered)
			<-ctx.Done()
			return ctx.Err()
		},
		Create: func(context.Context, string, Flags) (string, string, error) {
			createCount.Add(1)
			return "worker", "workspace", nil
		},
		Launch:  func(context.Context, string, string) error { return nil },
		Deliver: func(string, string, bool) error { return nil },
	}
	s := New(db, host)
	run, err := s.BeginTeamRun("owner", "Export chats")
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan error, 1)
	go func() {
		_, _, e := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"run": run, "role": "implementation", "spec": "Export chats"})
		started <- e
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("worker preflight did not start")
	}
	if err = s.StopTeam(t.Context(), "owner"); err != nil {
		t.Fatal(err)
	}
	select {
	case err = <-started:
		if err == nil {
			t.Fatal("worker start succeeded after StopTeam")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("worker start did not observe cancellation")
	}
	if createCount.Load() != 0 {
		t.Fatalf("created %d workers after cancellation", createCount.Load())
	}
	var status string
	if err = db.QueryRow("SELECT d.status FROM orch_dispatches d JOIN orch_team_runs tr ON tr.runId=d.runId WHERE tr.runId=?", run).Scan(&status); err != nil || status != "stopped" {
		t.Fatalf("dispatch status = %s, %v", status, err)
	}
}

func TestParallelStartRecoveryAndFencing(t *testing.T) {
	db, e := sql.Open("sqlite", filepath.Join(t.TempDir(), "state.db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, e = db.Exec(Schema); e != nil {
		t.Fatal(e)
	}
	var starts atomic.Int32
	host := Host{Options: func() Options { return Options{Enabled: true, Maximum: 1} }, Create: func(context.Context, string, Flags) (string, string, error) { starts.Add(1); return "child", "ws", nil }, Deliver: func(string, string, bool) error { return nil }}
	s := New(db, host)
	var g sync.WaitGroup
	var accepted, refused atomic.Int32
	for range 4 {
		g.Go(func() {
			_, _, e := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "Review", "agent": "codex"})
			var f *Failure
			switch {
			case e == nil:
				accepted.Add(1)
			case errors.As(e, &f) && f.Code == "worker_limit":
				refused.Add(1)
			default:
				t.Errorf("unexpected start: %v", e)
			}
		})
	}
	g.Wait()
	if starts.Load() != 1 || accepted.Load() != 1 || refused.Load() != 3 {
		t.Fatal(starts.Load(), accepted.Load(), refused.Load())
	}
	for _, table := range []string{"orch_runs", "orch_tasks", "orch_dispatches"} {
		var n int
		if e = db.QueryRow("SELECT count(*) FROM " + table).Scan(&n); e != nil || n != 1 {
			t.Fatal(table, n, e)
		}
	}
	if e = s.Recover(); e != nil {
		t.Fatal(e)
	}
	if e = s.Recover(); e != nil {
		t.Fatal(e)
	}
	workers, e := s.Workers("owner")
	if e != nil || workers[0]["status"] != "lost" {
		t.Fatal(workers, e)
	}
	mail, _, e := s.Run(t.Context(), "owner", "orchestration.inbox", Flags{})
	if e != nil {
		t.Fatal(e)
	}
	msgs := mail.([]Record)
	if len(msgs) != 1 || msgs[0]["stopReason"] != "lost" {
		t.Fatal(msgs)
	}
	_, _, e = s.Run(t.Context(), "child", "orchestration.send", Flags{"type": "worker_done", "body": "Late", "to": "coordinator", "outcome": "succeeded", "task-id": workers[0].str("taskId"), "dispatch-id": workers[0].str("id")})
	var f *Failure
	if !errors.As(e, &f) || f.Code != "dispatch_inactive" {
		t.Fatal(e)
	}
}
func TestStartFailureBreaker(t *testing.T) {
	db, e := sql.Open("sqlite", ":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, e = db.Exec(Schema); e != nil {
		t.Fatal(e)
	}
	host := Host{Options: func() Options { return Options{Enabled: true, Maximum: 4} }, Create: func(context.Context, string, Flags) (string, string, error) {
		return "", "", errors.New("Agent unavailable")
	}, Deliver: func(string, string, bool) error { return nil }}
	s := New(db, host)
	f := Flags{"spec": "Build"}
	for i := 0; i < 4; i++ {
		_, _, e = s.Run(t.Context(), "owner", "orchestration.worker-start", f)
		var failure *Failure
		if !errors.As(e, &failure) {
			t.Fatal(e)
		}
		if i == 3 {
			if failure.Code != "circuit_broken" {
				t.Fatal(e)
			}
			break
		}
		if failure.Code != "agent_readiness" {
			t.Fatal(e)
		}
		workers, e := s.Workers("owner")
		if e != nil {
			t.Fatal(e)
		}
		last := workers[len(workers)-1]
		f = Flags{"task": last.str("taskId"), "retry-of": last.str("id")}
	}
}

func TestNestedWorkerDepthCapsChildDispatches(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(Schema); err != nil {
		t.Fatal(err)
	}
	starts := 0
	s := New(db, Host{
		Options: func() Options { return Options{Enabled: true, Maximum: 4, NestedDepth: 1} },
		Create: func(context.Context, string, Flags) (string, string, error) {
			starts++
			return "child", "workspace", nil
		},
		Deliver: func(string, string, bool) error { return nil },
	})
	if _, _, err = s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "Check tests"}); err != nil {
		t.Fatal(err)
	}
	childRun, _, err := s.Run(t.Context(), "child", "orchestration.run-create", Flags{"objective": "Check docs"})
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = s.Run(t.Context(), "child", "orchestration.worker-start", Flags{"spec": "Check docs", "run": childRun.(Record).str("runId")})
	var failure *Failure
	if !errors.As(err, &failure) || failure.Code != "worker_depth" || starts != 1 {
		t.Fatal(starts, err)
	}
}

func TestFinishedWorkerWaitsBeforeClosingAndCanBeKeptOpen(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(Schema); err != nil {
		t.Fatal(err)
	}
	var closed []string
	s := New(db, Host{
		Options: func() Options { return Options{Enabled: true, Maximum: 4, AutoClose: true} },
		Create: func(_ context.Context, _ string, f Flags) (string, string, error) {
			return f["spec"], "workspace", nil
		},
		Deliver: func(string, string, bool) error { return nil },
		Release: func(thread string) error { closed = append(closed, thread); return nil },
	})
	for _, name := range []string{"docs", "tests"} {
		_, _, err = s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": name})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec("UPDATE orch_dispatches SET status='succeeded' WHERE threadId=?", name); err != nil {
			t.Fatal(err)
		}
		s.WorkerEvent(name, "idle", "")
	}
	s.releaseFinishedWorkers(time.Now().Add(time.Minute))
	if len(closed) != 0 {
		t.Fatal(closed)
	}
	var keepID string
	if err := db.QueryRow("SELECT id FROM orch_dispatches WHERE threadId='docs'").Scan(&keepID); err != nil {
		t.Fatal(err)
	}
	if err := s.DispatchActionUI(keepID, "worker-keep-open"); err != nil {
		t.Fatal(err)
	}
	s.releaseFinishedWorkers(time.Now().Add(3 * time.Minute))
	if len(closed) != 1 || closed[0] != "tests" {
		t.Fatal(closed)
	}
}

func newWorkerTestService(t *testing.T, delivered *[]string) (*Service, *sql.DB) {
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
	s := New(db, Host{
		Options: func() Options { return Options{Enabled: true, Maximum: 4} },
		Create: func(_ context.Context, _ string, f Flags) (string, string, error) {
			return f["spec"], "workspace", nil
		},
		Deliver: func(to, body string, _ bool) error {
			if to == "owner" {
				*delivered = append(*delivered, body)
			}
			return nil
		},
	})
	return s, db
}

func TestWorkerThatGoesIdleWithoutReportIsEscalatedOnce(t *testing.T) {
	var delivered []string
	s, _ := newWorkerTestService(t, &delivered)
	started, _, err := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "docs"})
	if err != nil {
		t.Fatal(err)
	}
	dispatch := started.(Record).str("dispatchId")
	s.WorkerEvent("docs", "idle", "I updated the README.")
	s.WorkerEvent("docs", "idle", "Still here.")
	if len(delivered) != 1 || !strings.Contains(delivered[0], "without sending worker_done") || !strings.Contains(delivered[0], "I updated the README.") {
		t.Fatalf("expected one escalation with the last output, got %q", delivered)
	}
	if _, _, err = s.Run(t.Context(), "owner", "orchestration.send", Flags{"to": "dispatch:" + dispatch, "body": "Please report", "subject": "Report"}); err != nil {
		t.Fatal(err)
	}
	s.WorkerEvent("docs", "idle", "")
	if len(delivered) != 2 {
		t.Fatalf("a new idle turn after coordinator mail was not reported: %q", delivered)
	}
}

func TestFailedWorkerTaskCanBeDispatchedAgain(t *testing.T) {
	for _, reason := range []string{"errored", "lost", "restart"} {
		t.Run(reason, func(t *testing.T) {
			var delivered []string
			s, db := newWorkerTestService(t, &delivered)
			started, _, err := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "docs"})
			if err != nil {
				t.Fatal(err)
			}
			dispatch := started.(Record).str("dispatchId")
			if reason == "restart" {
				if err = s.Recover(); err != nil {
					t.Fatal(err)
				}
			} else {
				s.WorkerEvent("docs", reason, "connection reset by peer")
			}
			var task string
			if err = db.QueryRow("SELECT status FROM orch_tasks").Scan(&task); err != nil || task != "ready" {
				t.Fatalf("task is %q after %s: %v", task, reason, err)
			}
			if _, _, err = s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"task": started.(Record).str("taskId"), "retry-of": dispatch, "agent": "codex"}); err != nil {
				t.Fatalf("could not retry the task after %s: %v", reason, err)
			}
		})
	}
}

func TestQueuedTasksListsWorkWaitingForAWorker(t *testing.T) {
	var delivered []string
	s, _ := newWorkerTestService(t, &delivered)
	created, _, err := s.Run(t.Context(), "owner", "orchestration.run-create", Flags{"objective": "Ship"})
	if err != nil {
		t.Fatal(err)
	}
	run := created.(Record).str("runId")
	build, _, err := s.Run(t.Context(), "owner", "orchestration.task-create", Flags{"run": run, "spec": "build", "task-title": "Build"})
	if err != nil {
		t.Fatal(err)
	}
	buildID := build.(Record).str("taskId")
	if _, _, err = s.Run(t.Context(), "owner", "orchestration.task-create", Flags{"run": run, "spec": "test", "task-title": "Test", "deps": buildID, "stage": "verify"}); err != nil {
		t.Fatal(err)
	}
	titles := func() []string {
		rows, err := s.QueuedTasks("owner")
		if err != nil {
			t.Fatal(err)
		}
		out := []string{}
		for _, row := range rows {
			out = append(out, row.str("title")+":"+row.str("status"))
		}
		return out
	}
	if got := strings.Join(titles(), ","); got != "Build:ready,Test:pending" {
		t.Fatalf("queue before start: %s", got)
	}
	if _, _, err = s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"run": run, "task": buildID, "agent": "codex"}); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(titles(), ","); got != "Test:pending" {
		t.Fatalf("queue after start: %s", got)
	}
	if rows, _ := s.QueuedTasks("someone-else"); len(rows) != 0 {
		t.Fatalf("queue leaked to another coordinator: %v", rows)
	}
}

func TestTeamResultRecoversOnceAndNeverWakesAStoppedRun(t *testing.T) {
	for _, stop := range []bool{false, true} {
		name := "restart"
		if stop {
			name = "stop"
		}
		t.Run(name, func(t *testing.T) {
			var delivered []string
			svc, db := newWorkerTestService(t, &delivered)
			team := &model.Team{ID: "test", Version: 1, MaxParallel: 1, Implementation: model.TeamRole{Provider: "codex", Model: "test"}}
			svc.host.Team = func(thread string) (*model.Team, string, string, error) {
				if thread == "owner" {
					return team, "coordinator", "workspace", nil
				}
				return team, "implementation", "workspace", nil
			}
			send := svc.host.Deliver
			svc.host.Deliver = func(to, body string, interrupt bool) error {
				if to == "owner" {
					return errors.New("coordinator unavailable")
				}
				return send(to, body, interrupt)
			}
			run, err := svc.BeginTeamRun("owner", "Check docs")
			if err != nil {
				t.Fatal(err)
			}
			d, _, err := svc.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "audit"})
			if err != nil {
				t.Fatal(err)
			}
			dispatch := d.(Record)
			report := "Verified a long report " + strings.Repeat("Б", 35000)
			if err = svc.FinishTeamWorker(t.Context(), dispatch.str("threadId"), report+"\nSOVIFF_RESULT "+dispatch.str("dispatchId")+" succeeded"); err != nil {
				t.Fatal(err)
			}
			if stop {
				if err = svc.StopTeam(t.Context(), "owner"); err != nil {
					t.Fatal(err)
				}
			}
			svc.host.Deliver = send
			restarted := New(db, svc.host)
			if err = restarted.Recover(); err != nil {
				t.Fatal(err)
			}
			checked, err := restarted.inbox("check", run, "owner", 5)
			if err != nil || len(checked.([]Record)) > 0 {
				t.Fatal("internal delivery exposed to check", err)
			}
			for range 3 {
				restarted.DeliverTeamResult("owner")
			}
			if stop {
				if len(delivered) > 0 {
					t.Fatal("stopped run woke coordinator")
				}
				return
			}
			if len(delivered) != 1 || strings.Contains(delivered[0], "Verified a long report") {
				t.Fatal("unexpected chat payload", len(delivered))
			}
			prompt, err := restarted.TeamResultPrompt("owner", delivered[0])
			if err != nil || !strings.Contains(prompt, "Check docs") || !strings.Contains(prompt, "Verified a long report") || !strings.Contains(prompt, "truncated") {
				t.Fatal("missing or unbounded evidence", err)
			}
			if _, err = restarted.TeamResultPrompt("owner", delivered[0]+" spoof"); err == nil {
				t.Fatal("tampered result accepted")
			}
		})
	}
}

func TestSlowTeamStopReleasesItsSlot(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "team-stop.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(Schema); err != nil {
		t.Fatal(err)
	}
	team := &model.Team{ID: "dev", Version: 1, Name: "Development", Implementation: model.TeamRole{Provider: "codex", Model: "astra"}, MaxParallel: 1}
	s := New(db, Host{
		Options: func() Options { return Options{Enabled: true, Maximum: 2} },
		Team: func(thread string) (*model.Team, string, string, error) {
			if thread == "owner" {
				return team, "coordinator", "workspace", nil
			}
			return team, "implementation", "workspace", nil
		},
		Create:    func(context.Context, string, Flags) (string, string, error) { return "worker", "workspace", nil },
		Launch:    func(context.Context, string, string) error { return nil },
		Deliver:   func(string, string, bool) error { return nil },
		Delivered: func(string, string) bool { return true },
		Stop:      func(string) error { return errors.New("Worker is still stopping") },
	})
	if _, err = s.BeginTeamRun("owner", "Export chats"); err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "Markdown"}); err != nil {
		t.Fatal(err)
	}
	if err = s.StopTeam(t.Context(), "owner"); err == nil {
		t.Fatal("slow stop was reported as finished")
	}
	s.WorkerEvent("worker", "stopped", "Stopped by user")
	rows, err := s.Workers("owner")
	if err != nil || len(rows) != 1 || rows[0].str("status") != "stopped" || rows[0].str("taskStatus") != "stopped" {
		t.Fatal(rows, err)
	}
}
