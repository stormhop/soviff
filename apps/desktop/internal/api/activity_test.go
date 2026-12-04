package api

import (
	"context"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/store"
	"sync/atomic"
	"testing"
	"time"
)

func TestWorkspaceNotificationPolicy(t *testing.T) {
	s := model.DefaultAppSettings()
	for _, tc := range []struct{ focused, muted, suppress, want bool }{{true, false, true, false}, {false, false, true, true}, {true, false, false, true}, {false, true, false, false}} {
		s.SuppressWhileFocused = tc.suppress
		if got := shouldNotify(s, "approval", tc.muted, tc.focused); got != tc.want {
			t.Fatal(tc, got)
		}
	}
}

func TestActivityDeliveryUsesNativeFocusAndWorkspace(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	db := h.DB()
	if err := db.AddProject(model.Project{ID: "test", Path: "/test", DisplayName: "Test"}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := db.Workspaces("test")
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	id := workspaces[0].ID
	badges := make(chan int, 16)
	notices := make(chan store.Activity, 8)
	a.Badge = func(n int) { badges <- n }
	a.DeliverActivity = func(row store.Activity, _ AppSettings) error { notices <- row; return nil }
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var focused atomic.Bool
	focused.Store(true)
	a.focusedWorkspace.Store(id)
	a.WatchActivity(ctx, focused.Load)
	expectBadge := func(n int) {
		t.Helper()
		select {
		case got := <-badges:
			if got != n {
				t.Fatalf("badge %d want %d", got, n)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("missing badge update")
		}
	}
	expectBadge(0)
	fail := func(run string) {
		t.Helper()
		if err := db.RecordCheckFailure(id, run, "Build", "Unit tests failed"); err != nil {
			t.Fatal(err)
		}
	}
	fail("foreground")
	expectBadge(1)
	expectBadge(0)
	for i, run := range []string{"other-workspace", "inactive-window"} {
		if i == 0 {
			a.focusedWorkspace.Store("elsewhere")
		} else {
			a.focusedWorkspace.Store(id)
			focused.Store(false)
		}
		fail(run)
		expectBadge(i + 1)
		select {
		case n := <-notices:
			if n.ID != "checks.failed:"+id+":"+run {
				t.Fatal(n)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("missing notification")
		}
	}
}
