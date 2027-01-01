package remote

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type testAgents struct {
	calls atomic.Int32
}

func (a *testAgents) RemoteProviders(project string) ([]model.Provider, error) {
	return []model.Provider{{ID: "agent", Name: "Agent", Ready: true, Binary: "private", Env: map[string]string{"password": "secret"}}}, nil
}
func (a *testAgents) ExecuteRemote(ctx context.Context, project string, c Command) Result {
	a.calls.Add(1)
	return Result{State: "sent", Thread: c.Thread}
}

func TestCommandReplay(t *testing.T) {
	for _, action := range []string{"send", "allow", "create", "stop", "queue", "steer", "deny"} {
		t.Run(action, func(t *testing.T) {
			a := &testAgents{}
			s := &session{ctx: t.Context(), device: device{Permission: "both", Project: "project"}, streamID: rand.Text(), agents: a}
			cmd := Command{ID: rand.Text(), Session: s.streamID, Action: action, Thread: "thread", Turn: "turn", Workspace: "ws", Provider: "agent"}
			switch action {
			case "create":
				cmd.Thread = ""
				cmd.Turn = ""
			case "send", "queue", "steer":
				cmd.Text = "Hello"
			case "allow", "deny":
				cmd.Approval = "request"
			}
			var wg sync.WaitGroup
			for range 24 {
				wg.Go(func() {
					res := s.execute(cmd)
					if res.State != "sent" && res.State != "pending" {
						t.Error(res)
					}
				})
			}
			wg.Wait()
			if a.calls.Load() != 1 || s.commands.lookup(cmd.ID).State != "sent" {
				t.Fatal("command replayed")
			}
			cmd.Provider = "another"
			if r := s.execute(cmd); r.State != "conflict" || a.calls.Load() != 1 {
				t.Fatal(r)
			}
		})
	}
}

func TestControlGrantsAndRequestValidation(t *testing.T) {
	db := database(t)
	p, _ := newPairing(db, "https://example.com")
	defer p.close()
	agents := &testAgents{}
	p.agents = agents
	h := handler{db: db, pair: p}
	for _, grant := range []string{"approve", "approve-control", "approve-requests", "approve-both"} {
		i := mustPanel(t, p, "issue", "a").Invite
		ticket, _, err := p.claim(i.secret, "browser")
		if err != nil {
			t.Fatal(err)
		}
		mustPanel(t, p, grant, p.invite.ID)
		key, _ := p.finish(ticket)
		s := p.sessions[key]
		control := grant == "approve-control" || grant == "approve-both"
		approvals := grant == "approve-requests" || grant == "approve-both"
		if s.can(ControlAgent) != control || s.can(Approve) != approvals {
			t.Fatal(grant)
		}
		call := func(path, body, origin string, want int) string {
			t.Helper()
			method := "GET"
			if body != "" {
				method = "POST"
			}
			req := httptest.NewRequest(method, path, strings.NewReader(body))
			req.AddCookie(&http.Cookie{Name: sessionName, Value: key})
			req.Header.Set("X-Soviff-Remote", "1")
			req.Header.Set("Origin", origin)
			req.Header.Set("Content-Type", "application/json")
			res := httptest.NewRecorder()
			h.ServeHTTP(res, req)
			if res.Code != want {
				t.Fatal(grant, path, res.Code)
			}
			return res.Body.String()
		}
		path := "/v1/commands"
		cmd := Command{ID: rand.Text(), Session: s.streamID, Action: "send", Workspace: "ws", Thread: "chat-a", Provider: "agent", Text: "test"}
		encode := func() string { b, _ := json.Marshal(cmd); return string(b) }
		call(path, encode(), "https://other.example", 403)
		if !control {
			call("/v1/options", "", p.origin, 403)
		} else {
			if info := call("/v1/options", "", p.origin, 200); strings.Contains(info, "secret") || strings.Contains(info, "private") {
				t.Fatal("provider data exposed")
			}
		}
		if grant == "approve" {
			call(path, encode(), p.origin, 403)
			continue
		}
		call(path, `{"settings":{"mode":"full-access"}}`, p.origin, 400)
		call(path, strings.Repeat("x", 100000), p.origin, 413)
		initial := agents.calls.Load()
		call(path, encode(), p.origin, 200)
		cmd.ID = rand.Text()
		cmd.Action = "allow"
		cmd.Approval = "approval"
		cmd.Text = ""
		cmd.Turn = "turn"
		call(path, encode(), p.origin, 200)
		n := initial
		if control {
			n++
		}
		if approvals {
			n++
		}
		if agents.calls.Load() != n {
			t.Fatal("wrong grants")
		}
		cmd.Action = "always"
		cmd.ID = rand.Text()
		call(path, encode(), p.origin, 200)
		cmd.Action = "send"
		cmd.Approval = ""
		cmd.Text = "  /full-access"
		cmd.ID = rand.Text()
		call(path, encode(), p.origin, 200)
		cmd.Session = rand.Text()
		cmd.Text = "different session"
		cmd.ID = rand.Text()
		call(path, encode(), p.origin, 200)
		if agents.calls.Load() != n {
			t.Fatal("unexpected action")
		}
		mustPanel(t, p, "revoke", s.ID)
		call(path, encode(), p.origin, http.StatusUnauthorized)
	}
}

func (a *testAgents) RemoteView(ctx context.Context, project string, v View) (any, error) {
	return map[string]string{"project": project}, nil
}

func TestWorkspaceGrants(t *testing.T) {
	db := database(t)
	p, _ := newPairing(db, "https://example.com")
	defer p.close()
	p.agents = &testAgents{}
	h := handler{db: db, pair: p}
	for _, access := range []FileAccess{{}, {Files: true}, {Files: true, Edit: true}, {Files: true, Git: true}, {Files: true, Edit: true, Git: true}} {
		i := mustPanel(t, p, "issue", "a").Invite
		ticket, _, err := p.claim(i.secret, "browser")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := p.manageAccess("approve-both", p.invite.ID, access); err != nil {
			t.Fatal(err)
		}
		key, _ := p.finish(ticket)
		s := p.sessions[key]
		request := func(origin string) *httptest.ResponseRecorder {
			r := httptest.NewRequest("POST", "/v1/workspace", strings.NewReader(`{"kind":"changes","workspace":"ws"}`))
			r.AddCookie(&http.Cookie{Name: sessionName, Value: key})
			r.Header.Set("X-Soviff-Remote", "1")
			r.Header.Set("Origin", origin)
			r.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			return w
		}
		if request("https://other.example").Code != 403 {
			t.Fatal("origin accepted")
		}
		w := request(p.origin)
		if (w.Code == 200) != access.Files {
			t.Fatal(access, w.Code)
		}
		for action, allowed := range map[string]bool{"save": access.Edit, "note": access.Files, "stage": access.Git, "unstage": access.Git, "commit": access.Git, "push": access.Git, "discard": false, "force-push": false, "delete": false} {
			c := Command{ID: rand.Text(), Session: s.streamID, Action: action, Workspace: "ws", Version: "snapshot"}
			if (s.execute(c).State == "sent") != allowed {
				t.Fatal(access, action)
			}
		}
		mustPanel(t, p, "revoke", s.ID)
		if request(p.origin).Code != 401 {
			t.Fatal("access after revoke")
		}
	}
}
