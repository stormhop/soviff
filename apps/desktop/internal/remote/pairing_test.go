package remote

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func mustPanel(t *testing.T, p *pairing, action, id string) panel {
	t.Helper()
	state, err := p.manage(action, id)
	if err != nil {
		t.Fatalf("%s: %v", action, err)
	}
	return state
}

func TestAtomicPairing(t *testing.T) {
	db := database(t)
	p, err := newPairing(db, "https://phone.example")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	now := time.Now()
	p.now = func() time.Time { return now }
	for _, id := range []string{"", "task", "unknown"} {
		if _, err := p.manage("issue", id); err == nil {
			t.Fatal("invalid grant")
		}
	}
	old := mustPanel(t, p, "issue", "a").Invite
	first := mustPanel(t, p, "issue", "a").Invite
	if !strings.HasPrefix(first.Image, "data:image/png;base64,") {
		t.Fatal("missing image")
	}
	if _, _, err := p.claim(old.secret, "test"); err == nil {
		t.Fatal("replaced QR")
	}
	var wins atomic.Int32
	var wg sync.WaitGroup
	for range 24 {
		wg.Go(func() {
			if _, _, err := p.claim(first.secret, "test"); err == nil {
				wins.Add(1)
			}
		})
	}
	wg.Wait()
	if wins.Load() != 1 {
		t.Fatal(wins.Load())
	}
	pending := mustPanel(t, p, "status", "").Invite
	if pending.Image != "" || pending.secret != "" || len(pending.Code) != 6 {
		t.Fatal("pending state")
	}
	if _, err := p.manage("approve", first.ID); err == nil {
		t.Fatal("stale approval")
	}
	if _, status := p.finish(pending.ticket); status != 202 {
		t.Fatal(status)
	}
	mustPanel(t, p, "deny", pending.ID)
	if _, status := p.finish(pending.ticket); status != 403 {
		t.Fatal(status)
	}
	stale := mustPanel(t, p, "issue", "a").Invite
	now = now.Add(pairTTL)
	if _, _, err := p.claim(stale.secret, "test"); err == nil {
		t.Fatal("expired QR")
	}
	issued := mustPanel(t, p, "issue", "a").Invite
	ticket, _, err := p.claim(issued.secret, "test")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, p, "approve", p.invite.ID)
	now = now.Add(pairTTL)
	if _, status := p.finish(ticket); status != 403 {
		t.Fatal(status)
	}
	issued = mustPanel(t, p, "issue", "a").Invite
	ticket, _, err = p.claim(issued.secret, "test")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, p, "approve", p.invite.ID)
	wins.Store(0)
	for range 12 {
		wg.Go(func() {
			if _, status := p.finish(ticket); status == 200 {
				wins.Add(1)
			}
		})
	}
	wg.Wait()
	if wins.Load() != 1 || len(p.sessions) != 1 {
		t.Fatal("duplicate session")
	}
	now = now.Add(sessionTTL)
	if len(mustPanel(t, p, "status", "").Devices) != 0 {
		t.Fatal("expired device")
	}
}

func TestRemoteRequestGuards(t *testing.T) {
	for _, origin := range []string{"http://test", "https://user@example.com", "https://example.com/", "https://example.com?token", "https://*.example.com", "https://example.com#fragment"} {
		if _, err := newPairing(nil, origin); err == nil {
			t.Fatal(origin)
		}
	}
	p, _ := newPairing(database(t), "https://example.com")
	defer p.close()
	h := handler{pair: p, db: p.db}
	secret := mustPanel(t, p, "issue", "a").Invite.secret
	check := func(host, origin, csrf, body string, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/v1/pair", strings.NewReader(body))
		r.Host = host
		r.Header.Set("Content-Type", "text/plain")
		r.Header.Set("Origin", origin)
		r.Header.Set("X-Soviff-Remote", csrf)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want || strings.Contains(w.Body.String(), secret) {
			t.Fatal(w.Code)
		}
	}
	check("other.example", p.origin, "1", secret, 403)
	check("example.com", "https://example.com.evil", "1", secret, 403)
	check("example.com", "", "1", secret, 403)
	check("example.com", p.origin, "", secret, 403)
	check("example.com", p.origin, "1", strings.Repeat("x", 129), 413)
	for range 11 {
		check("example.com", p.origin, "1", "x", 403)
	}
	check("example.com", p.origin, "1", secret, 429)
}

func TestRemoteTLSAndRevoke(t *testing.T) {
	var logs bytes.Buffer
	before := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(before)
	db := database(t)
	srv := httptest.NewUnstartedServer(nil)
	p, err := newPairing(db, "https://"+srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	srv.Config.Handler = handler{db: db, pair: p}
	srv.StartTLS()
	defer srv.Close()
	defer p.close()
	request := func(method, path, body string, c *http.Cookie, want int) *http.Response {
		t.Helper()
		r, err := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("Origin", srv.URL)
		r.Header.Set("Content-Type", "text/plain")
		r.Header.Set("X-Soviff-Remote", "1")
		if c != nil {
			r.AddCookie(c)
		}
		resp, err := srv.Client().Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want || resp.Header.Get("Cache-Control") != "no-store" {
			t.Fatal(path, resp.StatusCode)
		}
		if path == "/v1/pair" && want == 200 {
			var result struct{ Code string }
			if json.NewDecoder(resp.Body).Decode(&result) != nil || result.Code != mustPanel(t, p, "status", "").Invite.Code {
				t.Fatal("code mismatch")
			}
		}
		io.Copy(io.Discard, resp.Body)
		return resp
	}
	getCookie := func(res *http.Response, name string) *http.Cookie {
		t.Helper()
		for _, c := range res.Cookies() {
			if c.Name == name && c.Secure && c.HttpOnly && c.SameSite == http.SameSiteStrictMode && c.Path == "/" && c.Domain == "" && c.MaxAge > 0 {
				return c
			}
		}
		t.Fatal("missing protected cookie")
		return nil
	}
	secret := mustPanel(t, p, "issue", "a").Invite.secret
	ticket := getCookie(request("POST", "/v1/pair", secret, nil, 200), ticketName)
	request("POST", "/v1/pair", secret, nil, 403)
	const chat = "/v1/chat/status?project=a&thread=chat-a"
	request("GET", chat, "", ticket, 401)
	request("POST", "/v1/pair/finish", "", ticket, 202)
	pending := mustPanel(t, p, "status", "").Invite
	mustPanel(t, p, "approve", pending.ID)
	request("POST", "/v1/pair/finish", "", nil, 403)
	c := getCookie(request("POST", "/v1/pair/finish", "", ticket, 200), sessionName)
	request("POST", "/v1/pair/finish", "", ticket, 403)
	request("GET", chat, "", c, 200)
	request("GET", "/v1/chat/events?project=b&thread=chat-b", "", c, 403)
	request("POST", "/api/remote/panel", "", c, 404)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	dial := func(origin string) (*websocket.Conn, error) {
		ws, _, err := websocket.Dial(ctx, "wss://"+srv.Listener.Addr().String()+"/v1/session", &websocket.DialOptions{HTTPClient: srv.Client(), HTTPHeader: http.Header{"Origin": {origin}, "Cookie": {c.Name + "=" + c.Value}}})
		return ws, err
	}
	if ws, err := dial("https://other.example"); err == nil {
		ws.CloseNow()
		t.Fatal("foreign socket")
	}
	ws, err := dial(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	closed := ws.CloseRead(ctx)
	if err := ws.Ping(ctx); err != nil {
		t.Fatal(err)
	}
	state := mustPanel(t, p, "status", "")
	if len(state.Devices) != 1 || state.Devices[0].Permission != "read" || state.Devices[0].Last.IsZero() {
		t.Fatal("device not shown")
	}
	data, _ := json.Marshal(state)
	mustPanel(t, p, "revoke", state.Devices[0].ID)
	<-closed.Done()
	if ctx.Err() != nil {
		t.Fatal("socket remained open")
	}
	request("GET", chat, "", c, 401)
	if ws, err := dial(srv.URL); err == nil {
		ws.CloseNow()
		t.Fatal("reconnected after revoke")
	}
	for _, value := range []string{secret, ticket.Value, c.Value} {
		if strings.Contains(logs.String(), value) || bytes.Contains(data, []byte(value)) {
			t.Fatal("secret disclosed")
		}
	}
}

func TestSessionRestartAndLimits(t *testing.T) {
	db := database(t)
	p, err := newPairing(db, "https://remote.example")
	if err != nil {
		t.Fatal(err)
	}
	i := mustPanel(t, p, "issue", "a").Invite
	ticket, _, err := p.claim(i.secret, "browser")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, p, "approve", p.invite.ID)
	key, status := p.finish(ticket)
	if status != 200 {
		t.Fatal(status)
	}
	req := httptest.NewRequest("GET", "/v1/session", nil)
	req.AddCookie(&http.Cookie{Name: sessionName, Value: key})
	for range 4 {
		if p.authenticate(req, true) == nil {
			t.Fatal("missing session")
		}
	}
	if p.authenticate(req, true) != nil {
		t.Fatal("socket limit")
	}
	s := p.sessions[key]
	pending := mustPanel(t, p, "issue", "b").Invite
	p.close()
	if s.ctx.Err() == nil || p.authenticate(req, false) != nil {
		t.Fatal("live session after stop")
	}
	next, err := newPairing(db, p.origin)
	if err != nil {
		t.Fatal(err)
	}
	defer next.close()
	if next.authenticate(req, false) != nil {
		t.Fatal("session survived restart")
	}
	if _, _, err := next.claim(pending.secret, "browser"); err == nil {
		t.Fatal("QR survived restart")
	}
}

func TestDeviceOrderIsStable(t *testing.T) {
	p, err := newPairing(database(t), "https://remote.example")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	now := time.Now()
	p.now = func() time.Time { return now }
	keys := []string{}
	for _, name := range []string{"first", "second"} {
		i := mustPanel(t, p, "issue", "a").Invite
		ticket, _, err := p.claim(i.secret, name)
		if err != nil {
			t.Fatal(err)
		}
		mustPanel(t, p, "approve", p.invite.ID)
		key, _ := p.finish(ticket)
		keys = append(keys, key)
		now = now.Add(time.Minute)
	}
	for _, key := range keys {
		now = now.Add(time.Hour)
		r := httptest.NewRequest("GET", "/v1/chats", nil)
		r.AddCookie(&http.Cookie{Name: sessionName, Value: key})
		if p.authenticate(r, false) == nil {
			t.Fatal("missing session")
		}
		devices := mustPanel(t, p, "status", "").Devices
		if len(devices) != 2 || devices[0].Name != "first" {
			t.Fatal("device order changed after activity")
		}
	}
}
