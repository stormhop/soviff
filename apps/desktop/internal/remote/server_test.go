package remote

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func database(t *testing.T) *store.Store {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "sessions.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	for _, id := range []string{"a", "b", "task"} {
		p := model.Project{ID: id, Path: filepath.Join(t.TempDir(), id), DisplayName: id}
		if id == "task" {
			p.Task = &model.WorkTask{ThreadID: "chat-task"}
		}
		if err := db.AddProject(p); err != nil {
			t.Fatal(err)
		}
		ws, err := db.Workspaces(id)
		if err != nil || len(ws) != 1 {
			t.Fatal(ws, err)
		}
		if _, _, err := db.CreateThread(model.Thread{ID: "chat-" + id, WorkspaceID: ws[0].ID, Repo: p.Path, Title: "private", RemoteID: "secret", Status: model.ThreadIdle}); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := db.CreateThread(model.Thread{ID: "scratch", Status: model.ThreadIdle}); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestListenerLifecycle(t *testing.T) {
	t.Setenv("SOVIFF_REMOTE_ORIGIN", "")
	db := database(t)
	for _, args := range [][]string{nil, {"--remote=true"}, {"--remote", "extra"}, {"project"}} {
		if srv, err := StartIfRequested(args, db, nil); srv != nil || err != nil {
			t.Fatalf("unexpected start for %v: %v", args, err)
		}
	}
	srv, err := StartIfRequested([]string{"--remote"}, db, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	host, port, err := net.SplitHostPort(srv.Addr())
	if err != nil || host != "127.0.0.1" || port == "0" {
		t.Fatal(srv.Addr(), err)
	}
	client := http.Client{Timeout: 3 * time.Second}
	for _, tc := range []struct {
		method, path string
		code         int
	}{
		{"GET", "/", 200}, {"POST", "/v1/pair", 503}, {"GET", "/v1/chat/status?project=a&thread=chat-a", 401},
		{"GET", "/v1/chat/events", 401}, {"POST", "/api/chat/read", 404}, {"GET", "/api/events", 404},
		{"POST", "/api/fs/read", 404}, {"GET", "/v1/unknown", 404}, {"GET", "/v1/../api/settings", 404},
	} {
		req, err := http.NewRequest(tc.method, "http://"+srv.Addr()+tc.path, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer fake")
		req.Header.Set("X-Forwarded-User", "admin")
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != tc.code || res.Header.Get("Cache-Control") != "no-store" {
			t.Fatal(tc, res.StatusCode)
		}
	}
	if err := srv.Close(); err != nil {
		t.Fatal(err)
	}
	if conn, err := net.DialTimeout("tcp", srv.Addr(), time.Second); err == nil {
		conn.Close()
		t.Fatal("port still open")
	}
}

func TestPermissionIsolation(t *testing.T) {
	for _, grant := range []Permission{Read, ControlAgent, Approve, WriteFiles, Git, Terminal} {
		grants := Grants{"a": grant}
		for _, want := range []Permission{0, Read, ControlAgent, Approve, WriteFiles, Git, Terminal, 128, Read | Approve} {
			if grants.allows("a", want) != (grant == want) || grants.allows("b", want) {
				t.Fatal(grant, want)
			}
		}
	}
}

func TestScopedRoutes(t *testing.T) {
	db := database(t)

	p, _ := newPairing(db, "https://example.com")
	p.sessions["test"] = &session{device: device{Project: "a", Expires: time.Now().Add(time.Hour)}, ctx: t.Context()}
	h := handler{db: db, pair: p}

	get := func(path string, code int) string {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest("GET", path, nil)
		req.Header.Set("X-Soviff-Remote", "1")
		req.AddCookie(&http.Cookie{Name: sessionName, Value: "test"})
		h.ServeHTTP(w, req)
		if w.Code != code || code != 200 && w.Body.Len() != 0 {
			t.Fatal(path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	for _, route := range []string{"status", "events"} {
		for _, q := range []string{"project=a&thread=chat-b", "project=b&thread=chat-b", "project=a&thread=scratch", "project=task&thread=chat-task", "project=a", "thread=chat-a", "project=a&thread=missing"} {
			get("/v1/chat/"+route+"?"+q, 403)
		}
	}
	for _, path := range []string{"/api/settings", "/api/events", "/v1/account/sign-in", "/v1/terminal", "/v1/remote/start", "/v1/chat/%73tatus", "/v2/chat/status"} {
		get(path, 404)
	}
	p.sessions["test"].Project = "task"
	get("/v1/chat/status?project=task&thread=chat-task", 403)
	get("/v1/chat/events?project=task&thread=chat-task", 403)
	p.sessions["test"].Project = "a"
	const q = "?project=a&thread=chat-a"
	if got := get("/v1/chat/status"+q, 200); strings.TrimSpace(got) != `{"status":"idle"}` {
		t.Fatal(got)
	}
	get("/v1/chat/status"+q+"&project=b", 400)
	get("/v1/chat/status"+q+"&path=/tmp", 400)
	ev, err := db.SetThreadStatus("chat-a", model.ThreadRunning)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.SetThreadStatus("chat-b", model.ThreadRunning); err != nil {
		t.Fatal(err)
	}
	raw := get("/v1/chat/events"+q, 200)
	var result page
	if err := json.Unmarshal([]byte(raw), &result); err != nil || len(result.Events) != 1 || result.Events[0] != (event{ev.Seq, ev.Type}) || strings.Contains(raw, "data") || strings.Contains(raw, "secret") {
		t.Fatal(raw, err)
	}
	get("/v1/chat/events"+q+"&since=-1", 400)
	if err := db.RemoveProject("a"); err != nil {
		t.Fatal(err)
	}
	get("/v1/chat/status"+q, 403)
	get("/v1/chat/events"+q, 403)
}

func TestSubscriptionScope(t *testing.T) {
	db := database(t)
	s := scope{db, "a", "chat-b"}
	grants := Grants{"a": Read}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	if err := s.subscribe(ctx, grants, 0, nil); !errors.Is(err, errDenied) {
		t.Fatal(err)
	}
	s.thread = "chat-a"
	for _, ev := range []model.Event{{ThreadID: "chat-b", Type: model.EventThreadStatus}, {ThreadID: "chat-a", Type: model.EventThreadCreated}, {Type: model.EventThreadStatus}} {
		if _, ok := s.projectEvent(ev); ok {
			t.Fatal(ev)
		}
	}
	if _, ok := s.projectEvent(model.Event{ThreadID: "chat-a", Type: model.EventThreadStatus}); !ok {
		t.Fatal("missing status")
	}
}

func TestLiveSubscriptionRechecksAccess(t *testing.T) {
	db := database(t)
	s := scope{db, "a", "chat-a"}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	var received int
	err := s.subscribe(ctx, Grants{"a": Read}, 0, func(f frame) error {
		received++
		if f.ThreadID != "chat-a" || f.Snapshot == nil {
			t.Fatal("unexpected subscription")
		}
		switch received {
		case 1:
			if _, err := db.SetThreadStatus("chat-b", model.ThreadFailed); err != nil {
				t.Fatal(err)
			}
			_, err := db.SetThreadStatus("chat-a", model.ThreadRunning)
			return err
		case 2:
			if f.Snapshot.Status != model.ThreadRunning {
				t.Fatal("wrong thread status")
			}
			if err := db.RemoveProject("a"); err != nil {
				t.Fatal(err)
			}
			db.Hub().Publish(model.Event{ThreadID: "chat-a", Type: model.EventThreadStatus})
		default:
			t.Fatal("event delivered after access was removed")
		}
		return nil
	})
	if !errors.Is(err, errDenied) || received != 2 {
		t.Fatal(received, err)
	}
}
