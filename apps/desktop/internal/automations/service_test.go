package automations

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	_ "modernc.org/sqlite"
)

func TestNextOccurrence(t *testing.T) {
	for _, tc := range []struct{ trigger, after, want string }{
		{"15 9 * * 7", "2026-03-06T12:00:00-05:00", "2026-03-08T09:15:00-04:00"},
		{"0 9 */2 * MO", "2026-03-06T12:00:00-05:00", "2026-03-09T09:00:00-04:00"},
		{"30 1 * * *", "2026-11-01T01:29:00-04:00", "2026-11-01T01:30:00-04:00"},
		{"30 1 * * *", "2026-11-01T01:30:00-04:00", "2026-11-02T01:30:00-05:00"},
		{"hourly", "2026-11-01T01:30:00-04:00", "2026-11-01T01:30:00-05:00"},
		{"30 2 * * *", "2026-03-08T03:10:00-04:00", "2026-03-08T03:30:00-04:00"},
		{"hourly", "2026-03-06T23:59:00-05:00", "2026-03-07T00:30:00-05:00"},
		{"daily", "2026-03-07T03:00:00-05:00", "2026-03-08T03:30:00-04:00"},
		{"weekdays", "2026-03-06T12:00:00-05:00", "2026-03-09T02:30:00-04:00"},
		{"weekly", "2026-10-30T12:00:00-04:00", "2026-11-02T02:30:00-05:00"},
		{"*/15 8-10 * * MON-FRI", "2026-03-06T10:59:00-05:00", "2026-03-09T08:00:00-04:00"},
		{"RRULE:FREQ=WEEKLY;BYDAY=MO,TH;BYHOUR=10;BYMINUTE=3", "2026-03-06T10:59:00-05:00", "2026-03-09T10:03:00-04:00"},
		{"freq=hourly;byminute=1", "2026-03-08T01:59:00-05:00", "2026-03-08T03:01:00-04:00"},
		{"FREQ=DAILY;BYHOUR=23;BYMINUTE=5", "2026-03-06T23:06:00-05:00", "2026-03-07T23:05:00-05:00"},
	} {
		t.Run(tc.trigger, func(t *testing.T) {
			start, _ := time.Parse(time.RFC3339, tc.after)
			want, _ := time.Parse(time.RFC3339, tc.want)
			got, err := (Automation{Trigger: tc.trigger, Time: "02:30", Weekday: 1, Timezone: "America/New_York"}).next(start)
			if err != nil || !got.Equal(want) {
				t.Fatalf("got %v, %v; want %v", got, err, want)
			}
		})
	}
	for _, bad := range []string{"FREQ=HOURLY;BYHOUR=1", "FREQ=DAILY;BYDAY=MO", "FREQ=WEEKLY;BYDAY=XX", "FREQ=DAILY;COUNT=4", "FREQ=DAILY;BYMINUTE=60", "FREQ=DAILY;BYHOUR=0;BYHOUR=1", "* * * *", "88 * * * *", "*/90 * * * *", "0 8 31 FEB *"} {
		if _, err := (Automation{Trigger: bad}).next(time.Now()); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}
func testService(t *testing.T, launch Launch) *Service {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	if _, err = db.Exec("PRAGMA foreign_keys=ON"); err != nil {
		t.Fatal(err)
	}
	s, err := New(db, func(f func(*sql.Tx) ([]Change, error)) error {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		if _, err = f(tx); err != nil {
			tx.Rollback()
			return err
		}
		return tx.Commit()
	}, func(Automation) (string, error) { return ".", nil }, launch)
	if err != nil {
		t.Fatal(err)
	}
	return s
}
func create(t *testing.T, s *Service, enabled bool) Automation {
	t.Helper()
	result, err := s.Action("create", "", Automation{Name: "Audit", ProjectID: "project", Agent: "fake", PermissionMode: "ask", Prompt: "Summarize", Trigger: "* * * * *", Timezone: "UTC", WorkspaceMode: "new-worktree", SessionMode: "fresh", Enabled: enabled, TimeoutSec: 10, MissedRunGraceSec: 30, Precheck: "exit 1"})
	if err != nil {
		t.Fatal(err)
	}
	return result.(Automation)
}
func TestQueueAndTurnTimeout(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		calls := 0
		s := testService(t, func(ctx context.Context, _ Automation, _ *AutomationRun, _ func() error) error {
			calls++
			if calls == 1 {
				<-ctx.Done()
				return ctx.Err()
			}
			return nil
		})
		a := create(t, s, false)
		for range 2 {
			if _, err := s.Action("run-now", a.ID, Automation{}); err != nil {
				t.Fatal(err)
			}
		}
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go s.Run(ctx)
		synctest.Wait()
		runs, err := s.Runs(a.ID)
		if err != nil || len(runs) != 2 || runs[0].Status != "queued" || runs[1].Status != "running" {
			t.Fatal(runs, err)
		}
		time.Sleep(11 * time.Second)
		synctest.Wait()
		runs, err = s.Runs(a.ID)
		if err != nil || calls != 2 || runs[0].Status != "succeeded" || runs[1].Status != "failed" || runs[1].Reason != context.DeadlineExceeded.Error() {
			t.Fatal(runs, err)
		}
		if _, err = s.Action("delete", a.ID, Automation{}); err != nil {
			t.Fatal(err)
		}
		runs, _ = s.Runs(a.ID)
		if len(runs) != 0 {
			t.Fatal(runs)
		}
	})
}
func TestRestartGraceAndPrecheck(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := testService(t, func(context.Context, Automation, *AutomationRun, func() error) error {
			return errors.New("skipped run was launched")
		})
		a := create(t, s, true)
		time.Sleep(time.Until(a.NextRun.Add(time.Minute + 3*time.Second)))
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go s.Run(ctx)
		for {
			runs, err := s.Runs(a.ID)
			if err != nil {
				t.Fatal(err)
			}
			if len(runs) == 2 && runs[0].Status == "skipped" {
				if runs[1].Status != "missed" || runs[0].Reason != "exit status 1" {
					t.Fatal(runs)
				}
				break
			}
			synctest.Wait()
		}
		if _, err := s.Action("pause", a.ID, Automation{}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(2 * time.Minute)
		synctest.Wait()
		runs, _ := s.Runs(a.ID)
		if len(runs) != 2 {
			t.Fatal(runs)
		}
	})
}
func TestPrecheck(t *testing.T) {
	dir := t.TempDir()
	for _, tc := range []struct {
		cmd     string
		timeout time.Duration
		reason  string
	}{{"test -d .", time.Second, ""}, {"exit 9", time.Second, "exit status 9"}, {"sleep 30", 100 * time.Millisecond, context.DeadlineExceeded.Error()}} {
		ctx, cancel := context.WithTimeout(context.Background(), tc.timeout)
		err := runShell(ctx, tc.cmd, dir)
		cancel()
		if err == nil && tc.reason != "" || err != nil && err.Error() != tc.reason {
			t.Errorf("%s: %v", tc.cmd, err)
		}
	}
}

func TestScheduledPrecheckDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := testService(t, func(context.Context, Automation, *AutomationRun, func() error) error {
			t.Error("Skipped run dispatched")
			return nil
		})
		s.check = func(ctx context.Context, command, dir string) error { <-ctx.Done(); return ctx.Err() }
		a := create(t, s, true)
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go s.Run(ctx)
		time.Sleep(time.Until(a.NextRun))
		synctest.Wait()
		runs, err := s.Runs(a.ID)
		if err != nil || len(runs) != 1 || runs[0].Status != "prechecking" {
			t.Fatal(runs, err)
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		runs, err = s.Runs(a.ID)
		if err != nil || len(runs) != 2 || runs[1].Status != "skipped" || runs[1].Reason != context.DeadlineExceeded.Error() {
			t.Fatal(runs, err)
		}
	})
}

func TestDeleteCancelsRunningAndQueued(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		calls := 0
		stopped := false
		s := testService(t, func(ctx context.Context, _ Automation, _ *AutomationRun, _ func() error) error {
			calls++
			<-ctx.Done()
			stopped = true
			return ctx.Err()
		})
		a := create(t, s, false)
		for range 2 {
			if _, err := s.Action("run-now", a.ID, Automation{}); err != nil {
				t.Fatal(err)
			}
		}
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go s.Run(ctx)
		synctest.Wait()
		if _, err := s.Action("delete", a.ID, Automation{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		runs, err := s.Runs(a.ID)
		if err != nil || len(runs) != 0 || calls != 1 || !stopped {
			t.Fatal(runs, err, calls, stopped)
		}
	})
}
