package orchestration

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"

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
