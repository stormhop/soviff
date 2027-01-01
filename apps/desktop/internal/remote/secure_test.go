package remote

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

func boxForTest(t *testing.T, p *pairing, key, path string) ([]byte, *channel) {
	t.Helper()
	return sealForTest(t, p, key, envelope{Path: path})
}

func sealForTest(t *testing.T, p *pairing, key string, e envelope) ([]byte, *channel) {
	t.Helper()
	e.Boot = p.boot
	e.Time = p.now().UnixMilli()
	var salt [32]byte
	rand.Read(salt[:])
	c, err := derive(key, "/v2/box", salt[:])
	if err != nil {
		t.Fatal(err)
	}
	tag := sha256.Sum256([]byte(key))
	raw, _ := json.Marshal(e)
	return c.Seal(append(tag[:], salt[:]...), c.nonce(), raw, nil), c
}

func TestEncryptedRequest(t *testing.T) {
	t.Setenv("SOVIFF_REMOTE_CLIENT_ORIGIN", "https://client.example")
	p, err := newPairing(database(t), "https://relay.example")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	invite := mustPanel(t, p, "issue", "a").Invite
	ticket, _, err := p.claim(invite.secret, "phone")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, p, "approve", p.invite.ID)
	key, _ := p.finish(ticket)
	h := handler{pair: p, db: p.db}
	send := func(data []byte, origin string, want int) []byte {
		t.Helper()
		r := httptest.NewRequest("POST", "/v2/box", bytes.NewReader(data))
		r.Host = "relay.example"
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "application/octet-stream")
		w := httptest.NewRecorder()
		h.public(w, r)
		if w.Code != want {
			t.Fatal(w.Code, want)
		}
		return w.Body.Bytes()
	}
	packet, c := boxForTest(t, p, key, "/v1/chats")
	if bytes.Contains(packet, []byte(key)) || bytes.Contains(packet, []byte("/v1/chats")) {
		t.Fatal("exposed request")
	}
	send(packet, p.origin, 403)
	changed := bytes.Clone(packet)
	changed[len(changed)-1] ^= 1
	send(changed, p.client, 401)
	ciphertext := send(packet, p.client, 200)
	if bytes.Contains(ciphertext, []byte("chat-a")) {
		t.Fatal("exposed response")
	}
	c.index = 1
	decoded, err := c.Open(nil, c.nonce(), ciphertext, nil)
	if err != nil || !bytes.Contains(decoded, []byte("chat-a")) || bytes.Contains(decoded, []byte("chat-b")) {
		t.Fatal("invalid projection", err)
	}
	send(packet, p.client, 401)
	for _, path := range []string{"/v1/chats", "/reader.js", "/v1/commands", "/v1/session"} {
		req := httptest.NewRequest("GET", path, nil)
		req.Host = "relay.example"
		req.AddCookie(&http.Cookie{Name: sessionName, Value: key})
		w := httptest.NewRecorder()
		h.public(w, req)
		if w.Code != 404 {
			t.Fatal(path, w.Code)
		}
	}
}

type deviceFixture struct {
	testAgents
	raw string
}

func (v *deviceFixture) HasDevices(context.Context, string) bool             { return v.raw != "" }
func (v *deviceFixture) LoadDevices(context.Context, string) (string, error) { return v.raw, nil }
func (v *deviceFixture) SaveDevices(_ context.Context, _ string, raw string) error {
	v.raw = raw
	return nil
}

func TestStableRemoteRestart(t *testing.T) {
	db := database(t)
	vault := &deviceFixture{}
	proxy := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		r.URL.Scheme = "http"
		r.URL.Host = "127.0.0.1:" + os.Getenv("SOVIFF_REMOTE_PORT")
		req, _ := http.NewRequestWithContext(r.Context(), "GET", r.URL.String(), nil)
		req.Host = host
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer resp.Body.Close()
		io.Copy(w, resp.Body)
	}))
	defer proxy.Close()
	temp, err := listen(db, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse("http://" + temp.Addr())
	port, _ := strconv.Atoi(u.Port())
	temp.Close()
	t.Setenv("SOVIFF_REMOTE_PORT", strconv.Itoa(port))
	t.Setenv("SOVIFF_REMOTE_ORIGIN", proxy.URL)
	start := func() (*Manager, *pairing) {
		srv, err := StartIfRequested([]string{"--remote"}, db, nil)
		if err != nil {
			t.Fatal(err)
		}
		m := NewManager(db, srv, proxy.Client().Transport, nil, vault, Source{})
		t.Cleanup(m.Close)
		waitState(t, m, "ready", 2*time.Second)
		return m, srv.pair.Load()
	}
	m, p := start()
	i := mustPanel(t, p, "issue", "a").Invite
	ticket, _, err := p.claim(i.secret, "phone")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.manageAccess("approve", p.invite.ID, FileAccess{}); err != nil {
		t.Fatal(err)
	}
	key, status := p.finish(ticket)
	if status != 200 {
		t.Fatal(status)
	}
	old, _ := boxForTest(t, p, key, "/v1/chats")
	m.Close()
	m, p = start()
	if _, _, err := p.openBox(old, "/v2/box"); err == nil {
		t.Fatal("old boot")
	}
	packet, _ := boxForTest(t, p, key, "/v1/chats")
	if _, _, err := p.openBox(packet, "/v2/box"); err != nil {
		t.Fatal("device not restored")
	}
	mustPanel(t, p, "revoke", p.sessions[key].ID)
	m.Close()
	_, p = start()
	if len(p.sessions) != 0 {
		t.Fatal("revoked device restored")
	}
}

func (a *testAgents) RemoteTasks(ctx context.Context, project, service string) ([]Task, error) {
	return []Task{{ID: project, Kind: service}}, nil
}

func TestSeparateRemoteServiceGrants(t *testing.T) {
	agents := &testAgents{}
	s := &session{ctx: t.Context(), device: device{Project: "a", Permission: "control"}, agents: agents, streamID: "stream"}
	cmd := Command{ID: "mobile-attachment-00001", Session: "stream", Action: "send", Workspace: "ws", Provider: "agent", Thread: "chat-a", Text: "test", Uploads: []Upload{{Name: "file.txt", Data: "eA=="}}}
	if s.execute(cmd).State != "denied" {
		t.Fatal("unapproved attachment")
	}
	s.Attachments = true
	if s.execute(cmd).State != "sent" {
		t.Fatal("approved attachment")
	}
	half := strings.Repeat("A", 700000)
	for i, files := range [][]Upload{make([]Upload, MaxUploads+1), {{Data: strings.Repeat("A", 1400004)}}, {{Data: half}, {Data: half}, {Data: half}, {Data: half}, {Data: half}, {Data: half + half[:4000]}}} {
		oversized := cmd
		oversized.ID = "mobile-attachment-1000" + strconv.Itoa(i)
		oversized.Uploads = files
		if s.execute(oversized).State != "denied" {
			t.Fatal("oversized attachments", i)
		}
	}
	s.Permission = "read"
	cmd.ID = "mobile-attachment-00002"
	if s.execute(cmd).State != "denied" {
		t.Fatal("read-only attachment")
	}
	for _, row := range []struct {
		name    string
		enabled *bool
	}{{"Jira", &s.Jira}, {"GitLab", &s.GitLab}, {"GitHub", &s.GitHub}} {
		*row.enabled = true
		for _, service := range []string{"GitLab", "GitHub", "Jira", "other"} {
			w := httptest.NewRecorder()
			s.tasks(w, httptest.NewRequest("GET", "/v1/tasks?service="+service, nil))
			if (w.Code == 200) != (row.name == service) {
				t.Fatal(row.name, service, w.Code)
			}
		}
		*row.enabled = false
	}
}

func TestTerminalPermissionsFailClosed(t *testing.T) {
	p, err := newPairing(database(t), "https://test.example")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	i := mustPanel(t, p, "issue", "a").Invite
	if _, _, err := p.claim(i.secret, "browser"); err != nil {
		t.Fatal(err)
	}
	for _, grant := range []FileAccess{{Input: true}, {TerminalKey: "unknown"}, {Attachments: true}} {
		if _, err := p.manageAccess("approve", p.invite.ID, grant); err == nil {
			t.Fatal("unsupported grant")
		}
	}
}

func TestPairingRetry(t *testing.T) {
	p, err := newPairing(database(t), "https://relay.example")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	now := time.Now()
	p.now = func() time.Time { return now }
	key := mustPanel(t, p, "issue", "a").Invite.secret
	h := handler{pair: p, db: p.db}
	post := func(path, attempt string, want int) string {
		t.Helper()
		packet, c := sealForTest(t, p, key, envelope{Post: true, Path: path, Attempt: attempt})
		r := httptest.NewRequest("POST", "/v2/box", bytes.NewReader(packet))
		r.Host = "relay.example"
		r.Header.Set("Origin", p.client)
		r.Header.Set("Content-Type", "application/octet-stream")
		w := httptest.NewRecorder()
		h.public(w, r)
		if w.Code != want {
			t.Fatal(path, w.Code, want)
		}
		if want != 200 {
			return ""
		}
		c.index = 1
		raw, err := c.Open(nil, c.nonce(), w.Body.Bytes(), nil)
		var data struct{ Key string }
		if err != nil || json.Unmarshal(raw, &data) != nil || data.Key == "" {
			t.Fatal("missing response", err)
		}
		return data.Key
	}
	const attempt = "110e8400-e29b-41d4-a716-446655440000"
	const claim = "/v1/pair"
	const finish = claim + "/finish"
	ticket := post(claim, attempt, 200)
	post(claim, "220e8400-e29b-41d4-a716-446655440000", 401)
	post(finish, attempt, 401)
	if post(claim, attempt, 200) != ticket {
		t.Fatal("duplicate claim")
	}
	mustPanel(t, p, "approve", p.invite.ID)
	key = ticket
	session := post(finish, attempt, 200)
	if post(finish, attempt, 200) != session || len(p.sessions) != 1 {
		t.Fatal("duplicate session")
	}
	now = now.Add(46 * time.Second)
	post(finish, attempt, 401)
}
