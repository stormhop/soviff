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

func TestActivityPageHTTPAcceptsSourceAndQuery(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	if _, err := h.DB().AddServiceEvents([]store.Activity{{ID: "jira:one", SpaceID: "s", Service: "Jira", AccountID: "a", ProjectID: "p", Kind: "service.status", Context: "КОД", Item: "APP-1", Title: "Заголовок", CreatedAt: time.Now().UTC().Format(time.RFC3339Nano)}}); err != nil {
		t.Fatal(err)
	}
	a := &API{Harness: h, Store: h.store}
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/activity/page", strings.NewReader(`{"page":1,"limit":20,"sources":["Jira"],"status":"All","unreadsOnly":false,"query":"код"}`))
	req.Header.Set("Content-Type", "application/json")
	a.ServeHTTP(w, req)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"total":1`) || !strings.Contains(w.Body.String(), `"id":"jira:one"`) {
		t.Fatalf("got %d %s", w.Code, w.Body)
	}
}

func TestProjectlessChatNotificationsHaveIndependentFocus(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	notices := make(chan store.Activity, 4)
	a.DeliverActivity = func(row store.Activity, _ AppSettings) error { notices <- row; return nil }
	postJSON(t, a, "settings/set", map[string]any{"patch": map[string]any{"notificationsEnabled": true, "suppressWhileFocused": true, "notifyApproval": true}})
	a.WatchActivity(ctx, func() bool { return true })
	postJSON(t, a, "activity/presence", map[string]any{"threadId": "first", "always": true})
	for _, id := range []string{"first", "second"} {
		if _, _, err := h.db.CreateThread(model.Thread{ID: id, Title: id}); err != nil {
			t.Fatal(err)
		}
		if _, err := h.db.RequestApproval(model.Approval{ID: id, ThreadID: id, Kind: "command", Summary: "Confirm"}); err != nil {
			t.Fatal(err)
		}
	}
	select {
	case notice := <-notices:
		if notice.ThreadID != "second" || notice.WorkspaceID != "" || notice.SpaceID != "" {
			t.Fatal(notice)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("missing global chat notification")
	}
}

func TestServiceNotificationPreferences(t *testing.T) {
	s := model.DefaultAppSettings()
	s.Spaces = []model.Space{{ID: "work", Notifications: "attention"}, {ID: "muted", Notifications: "off"}}
	if !shouldNotify(s, "service.mention", false, false) || shouldNotify(s, "service.comment", false, true) ||
		shouldNotify(s.ForSpace("work"), "service.review", false, false) || shouldNotify(s.ForSpace("muted"), "service.status", false, false) {
		t.Fatal("notification policy must honor focus and space preferences")
	}
	s.SuppressWhileFocused = false
	s.NotifyChecks = false
	if !shouldNotify(s, "service.comment", false, true) || shouldNotify(s, "service.checks.failed", false, false) {
		t.Fatal("CI and inbox settings should be respected independently")
	}
	s.NotifyServices = false
	if shouldNotify(s, "service.status", false, false) || !shouldNotify(s, "completed", false, false) {
		t.Fatal("inbox toggle must not affect chats")
	}
	s.NotificationsEnabled = false
	s.NotifyServices = true
	if shouldNotify(s, "service.comment", false, false) {
		t.Fatal("master switch must override inbox setting")
	}
}
