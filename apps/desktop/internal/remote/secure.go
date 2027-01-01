package remote

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
)

const protocolVersion = 4
const uploadTimeout = time.Minute

func secretKey() string {
	var key [32]byte
	rand.Read(key[:])
	return base64.RawURLEncoding.EncodeToString(key[:])
}

type envelope struct {
	Attempt string `json:"attempt,omitempty"`
	prior   *pairReceipt
	Path    string `json:"path"`
	Body    string `json:"body"`
	Post    bool   `json:"post"`
	Boot    string `json:"boot"`
	Time    int64  `json:"time"`
	secret  string
	role    string
}

type channel struct {
	cipher.AEAD
	index uint64
}

func (c *channel) nonce() []byte {
	var v [12]byte
	binary.BigEndian.PutUint64(v[4:], c.index)
	return v[:]
}

func (c *channel) seal(value any) ([]byte, error) {
	raw, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	c.index++
	if c.index == 0 {
		return nil, errDenied
	}
	return c.Seal(nil, c.nonce(), raw, nil), nil
}

func derive(secret, endpoint string, salt []byte) (*channel, error) {
	key, err := hkdf.Key(sha256.New, []byte(secret), salt, "Soviff Remote v4 "+endpoint, 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &channel{AEAD: aead}, nil
}

func (p *pairing) openBox(payload []byte, endpoint string) (envelope, *channel, error) {
	var e envelope
	if len(payload) < 80 {
		return e, nil, errDenied
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	p.expire(now)
	if p.closed {
		return e, nil, errDenied
	}
	match := func(key string) bool { return key != "" && sha256.Sum256([]byte(key)) == [32]byte(payload[:32]) }
	if p.invite != nil {
		if match(p.invite.secret) {
			e.secret = p.invite.secret
			e.role = "pair"
		}
		if match(p.invite.ticket) {
			e.secret = p.invite.ticket
			e.role = "finish"
		}
	}
	for key := range p.sessions {
		if match(key) {
			e.secret = key
			e.role = "session"
			break
		}
	}
	if e.secret == "" && endpoint == "/v2/box" {
		for _, receipt := range p.receipts {
			if match(receipt.previous) {
				e.role = "receipt"
				e.secret = receipt.previous
				e.prior = &receipt
				break
			}
		}
	}
	if e.secret == "" {
		return e, nil, errDenied
	}
	salt := [32]byte(payload[32:64])
	if _, seen := p.seen[salt]; seen {
		return e, nil, errDenied
	}
	c, err := derive(e.secret, endpoint, salt[:])
	if err != nil {
		return e, nil, err
	}
	raw, err := c.Open(nil, c.nonce(), payload[64:], nil)
	if err != nil || json.Unmarshal(raw, &e) != nil {
		return e, nil, errDenied
	}
	if e.prior != nil && (e.Attempt != e.prior.attempt || !e.Post || e.Path != e.prior.path) {
		return e, nil, errDenied
	}
	if e.Boot != p.boot {
		return e, nil, errDenied
	}
	at := time.UnixMilli(e.Time)
	if at.Before(now.Add(-2*time.Minute)) || at.After(now.Add(2*time.Minute)) {
		return e, nil, errDenied
	}
	if p.seen == nil {
		p.seen = map[[32]byte]time.Time{}
	}
	if len(p.seen) >= 4096 {
		for k, expiry := range p.seen {
			if now.After(expiry) {
				delete(p.seen, k)
			}
		}
		if len(p.seen) >= 4096 {
			return e, nil, errDenied
		}
	}
	p.seen[salt] = at.Add(2 * time.Minute)
	return e, c, nil
}

func (h handler) public(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	p := h.pair
	if p == nil {
		h.ServeHTTP(w, r)
		return
	}
	if "https://"+r.Host != p.origin || r.URL.IsAbs() || r.URL.RawPath != "" {
		w.WriteHeader(403)
		return
	}
	if r.URL.Path == "/v1/health" {
		h.ServeHTTP(w, r)
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/v2/") {
		if strings.HasPrefix(r.URL.Path, "/v1/") || p.client != p.origin {
			w.WriteHeader(404)
			return
		}
		h.ServeHTTP(w, r)
		return
	}
	if r.URL.Path == "/v2/hello" && r.Method == "GET" {
		w.Header().Set("Access-Control-Allow-Origin", p.client)
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"protocol": protocolVersion, "boot": p.boot, "time": p.now().UnixMilli()})
		return
	}
	if origins := r.Header.Values("Origin"); len(origins) != 1 || origins[0] != p.client || r.URL.RawQuery != "" {
		w.WriteHeader(403)
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", p.client)
	w.Header().Set("Vary", "Origin")
	if r.Method == "OPTIONS" {
		w.Header().Set("Access-Control-Allow-Methods", "POST")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.WriteHeader(204)
		return
	}
	if r.Method == "GET" && r.URL.Path == "/v2/stream" {
		h.socket(w, r)
		return
	}
	if r.Method != "POST" || (r.URL.Path != "/v2/box" && r.URL.Path != "/v2/action") || r.Header.Get("Content-Type") != "application/octet-stream" {
		w.WriteHeader(404)
		return
	}
	if r.URL.Path == "/v2/action" {
		control := http.NewResponseController(w)
		_ = control.SetReadDeadline(time.Now().Add(uploadTimeout))
		_ = control.SetWriteDeadline(time.Now().Add(uploadTimeout + 10*time.Second))
	}
	payload, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 6<<20))
	if err != nil {
		w.WriteHeader(413)
		return
	}
	e, c, err := p.openBox(payload, r.URL.Path)
	if err != nil {
		w.WriteHeader(401)
		return
	}
	if e.prior != nil {
		reply(w, c, e.prior.response)
		return
	}
	u, err := url.ParseRequestURI(e.Path)
	if err != nil || u.Host != "" || !strings.HasPrefix(u.Path, "/v1/") || u.Path == "/v1/health" || u.Path == "/v1/session" || u.Path == "/v1/chat/stream" {
		w.WriteHeader(400)
		return
	}
	if e.role == "pair" {
		e.Body = e.secret
	}
	method := "GET"
	if e.Post {
		method = "POST"
	}
	inner, err := http.NewRequestWithContext(r.Context(), method, e.Path, strings.NewReader(e.Body))
	if err != nil {
		w.WriteHeader(400)
		return
	}
	inner.Host = r.Host
	inner.Header.Set("Origin", p.origin)
	inner.Header.Set("X-Soviff-Remote", "1")
	inner.Header.Set("User-Agent", r.UserAgent())
	inner.Header.Set("Content-Type", "application/json")
	switch e.role {
	case "pair":
		if e.Path != "/v1/pair" || !e.Post {
			w.WriteHeader(403)
			return
		}
		inner.Header.Set("Content-Type", "text/plain")
	case "finish":
		if e.Path != "/v1/pair/finish" || !e.Post {
			w.WriteHeader(403)
			return
		}
		inner.Header.Set("Content-Type", "text/plain")
		inner.AddCookie(&http.Cookie{Name: ticketName, Value: e.secret})
	case "session":
		inner.AddCookie(&http.Cookie{Name: sessionName, Value: e.secret})
	}
	record := httptest.NewRecorder()
	h.ServeHTTP(record, inner)
	var rotated string
	for _, cookie := range record.Result().Cookies() {
		if cookie.Value != "" {
			rotated = cookie.Value
		}
	}
	var until int64
	if rotated != "" && e.role == "finish" {
		p.mu.Lock()
		if session := p.sessions[rotated]; session != nil {
			until = session.Expires.UnixMilli()
		}
		p.mu.Unlock()
	}
	response, err := json.Marshal(map[string]any{"status": record.Code, "body": record.Body.String(), "key": rotated, "until": until})
	if err != nil {
		w.WriteHeader(500)
		return
	}
	if rotated != "" && len(e.Attempt) == 36 && (e.role == "pair" || e.role == "finish") {
		p.mu.Lock()
		p.receipts = append(p.receipts, pairReceipt{path: e.Path, previous: e.secret, attempt: e.Attempt, response: response, next: rotated, until: p.now().Add(45 * time.Second)})
		p.mu.Unlock()
	}
	reply(w, c, response)
}

func reply(w http.ResponseWriter, c *channel, response json.RawMessage) {
	data, err := c.seal(response)
	if err != nil {
		w.WriteHeader(500)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Write(data)
}

func (h handler) socket(w http.ResponseWriter, r *http.Request) {
	p := h.pair
	u, _ := url.Parse(p.client)
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{u.Host}})
	if err != nil {
		return
	}
	defer ws.CloseNow()
	ws.SetReadLimit(8192)
	timeout, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	typ, payload, err := ws.Read(timeout)
	cancel()
	if err != nil || typ != websocket.MessageBinary {
		return
	}
	e, c, err := p.openBox(payload, r.URL.Path)
	if err != nil || e.role != "session" || e.Post || !p.permit(false) {
		return
	}
	path, err := url.ParseRequestURI(e.Path)
	if err != nil {
		return
	}
	auth := r.Clone(r.Context())
	auth.Header.Del("Cookie")
	auth.AddCookie(&http.Cookie{Name: sessionName, Value: e.secret})
	s := p.authenticate(auth, true)
	if s == nil {
		return
	}
	defer func() { p.mu.Lock(); s.sockets--; p.mu.Unlock() }()
	if path.Path == "/v1/terminal" {
		since, err := strconv.ParseInt(path.Query().Get("since"), 10, 64)
		if err == nil && since >= 0 {
			h.terminalSocket(r.Context(), ws, c, s, since, path.Query().Get("key"))
		}
		return
	}
	ctx, stop := context.WithCancel(ws.CloseRead(r.Context()))
	defer stop()
	unbind := context.AfterFunc(s.ctx, stop)
	defer unbind()
	send := func(value any) error {
		body, err := c.seal(value)
		if err != nil {
			return err
		}
		write, done := context.WithTimeout(ctx, 10*time.Second)
		defer done()
		return ws.Write(write, websocket.MessageBinary, body)
	}
	q := path.Query()
	switch path.Path {
	case "/v1/session":
		if send(true) != nil {
			return
		}
		<-ctx.Done()
	case "/v1/chat/stream":
		since, err := strconv.ParseUint(q.Get("since"), 10, 63)
		if err != nil {
			return
		}
		chat := scope{db: h.db, project: q.Get("project"), thread: q.Get("thread")}
		err = chat.subscribe(ctx, Grants{s.Project: Read}, since, func(f frame) error { f.Session = s.streamID; return send(f) })
		if errors.Is(err, errDenied) {
			ws.Close(websocket.StatusPolicyViolation, "Access denied")
		}
	}
}
