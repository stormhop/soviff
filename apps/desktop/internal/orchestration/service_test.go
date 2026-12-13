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

	_ "modernc.org/sqlite"
)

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
