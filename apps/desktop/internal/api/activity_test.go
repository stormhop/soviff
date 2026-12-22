package api

import (
	"context"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestOnboardingNotificationDelivery(t *testing.T) {
	a := &API{Store: &Store{Dir: t.TempDir()}}
	for _, tt := range []struct {
		name        string
		route       string
		deliveryErr error
		wantStatus  int
		wantBody    string
	}{
		{"denied during onboarding", "test-onboarding", ErrNotificationsBlocked, 200, `"blocked"`},
		{"sent during onboarding", "test-onboarding", nil, 200, `"sent"`},
		{"denied in settings", "test", ErrNotificationsBlocked, 400, `{"error":"Allow notifications in system settings"}`},
		{"other delivery error", "test-onboarding", errors.New("delivery failed"), 400, `{"error":"delivery failed"}`},
	} {
		t.Run(tt.name, func(t *testing.T) {
			a.DeliverActivity = func(store.Activity, AppSettings) error { return tt.deliveryErr }
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/api/notifications/"+tt.route, strings.NewReader("{}"))
			req.Header.Set("Content-Type", "application/json")
			a.ServeHTTP(w, req)
			if w.Code != tt.wantStatus || strings.TrimSpace(w.Body.String()) != tt.wantBody {
				t.Fatalf("got %d %s, want %d %s", w.Code, w.Body, tt.wantStatus, tt.wantBody)
			}
		})
	}
}

func TestWorkspaceNotificationPolicy(t *testing.T) {
	s := model.DefaultAppSettings()
	for _, tc := range []struct{ focused, muted, suppress, want bool }{{true, false, true, false}, {false, false, true, true}, {true, false, false, true}, {false, true, false, false}} {
		s.SuppressWhileFocused = tc.suppress
		if got := shouldNotify(s, "approval", tc.muted, tc.focused); got != tc.want {
			t.Fatal(tc, got)
		}
	}
}

func TestTaskNotificationsIncludeFailures(t *testing.T) {
	for _, enabled := range []bool{true, false} {
		s := model.DefaultAppSettings()
		s.NotifyDone = enabled
		for _, kind := range []string{"completed", "failed", "setup.failed"} {
			if got := shouldNotify(s, kind, false, false); got != enabled {
				t.Fatalf("%s with notifyDone=%v: got %v", kind, enabled, got)
			}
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

func TestSessionNotificationOverrides(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	db := h.DB()
	if err := db.AddProject(model.Project{ID: "p", Path: "/repo", DisplayName: "P"}); err != nil {
		t.Fatal(err)
	}
	rows, err := db.Workspaces("p")
	if err != nil || len(rows) != 1 {
		t.Fatal(rows, err)
	}
	ws := rows[0].ID
	for _, id := range []string{"one", "two"} {
		if _, _, err := db.CreateThread(model.Thread{ID: id, WorkspaceID: ws, Repo: "/repo"}); err != nil {
			t.Fatal(err)
		}
	}
	notices := make(chan store.Activity, 8)
	a.DeliverActivity = func(row store.Activity, _ AppSettings) error { notices <- row; return nil }
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a.WatchActivity(ctx, func() bool { return false })
	approval := func(id, thread string) {
		t.Helper()
		if _, err := db.RequestApproval(model.Approval{ID: id, ThreadID: thread, Kind: "command", Summary: "Test"}); err != nil {
			t.Fatal(err)
		}
	}
	expect := func(id string) {
		t.Helper()
		select {
		case got := <-notices:
			if got.ID != "approval:"+id {
				t.Fatalf("notice %s, expected %s", got.ID, id)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("missing notice", id)
		}
	}
	if _, err := db.ChangeThreadAttention("one", "mute"); err != nil {
		t.Fatal(err)
	}
	approval("muted", "one")
	approval("ordinary", "two")
	expect("ordinary")
	if _, err := db.UpdateWorkspace(ws, func(w *model.Workspace) error { w.IsMuted = true; return nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ChangeThreadAttention("one", "unmute"); err != nil {
		t.Fatal(err)
	}
	approval("inherited", "two")
	approval("enabled", "one")
	expect("enabled")
}
