package remote

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
)

const sessionName = "__Host-soviff"
const ticketName = "__Host-soviff-pair"

func cookie(r *http.Request, name string) string {
	c := r.CookiesNamed(name)
	if len(c) != 1 {
		return ""
	}
	return c[0].Value
}

func setCookie(w http.ResponseWriter, name, value string, ttl time.Duration) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: int(ttl.Seconds())})
}

func (p *pairing) permit(pair bool) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	if !now.Before(p.window) {
		p.window = now.Add(time.Minute)
		p.attempts = 0
		p.requests = 0
	}
	if p.closed || p.requests >= 600 || pair && p.attempts >= 12 {
		return false
	}
	p.requests++
	if pair {
		p.attempts++
	}
	return true
}

func (p *pairing) validSource(r *http.Request, socket bool) bool {
	if "https://"+r.Host != p.origin {
		return false
	}
	origins := r.Header.Values("Origin")
	if len(origins) > 0 || r.Method != "GET" || socket {
		if len(origins) != 1 || origins[0] != p.origin {
			return false
		}
	}
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
		return false
	}
	return socket || r.Header.Get("X-Soviff-Remote") == "1"
}

func (p *pairing) exchange(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" || r.Header.Get("Content-Type") != "text/plain" {
		w.WriteHeader(400)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 128))
	if err != nil {
		w.WriteHeader(413)
		return
	}
	if r.URL.Path == "/v1/pair" {
		name := "Browser"
		for _, platform := range []string{"iPhone", "iPad", "Android", "Macintosh", "Windows", "Linux"} {
			if strings.Contains(r.UserAgent(), platform) {
				name = platform
				break
			}
		}
		ticket, code, err := p.claim(string(body), name)
		if err != nil {
			w.WriteHeader(403)
			return
		}
		setCookie(w, ticketName, ticket, codeTTL)
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"code": code})
		return
	}
	key, status := p.finish(cookie(r, ticketName))
	if status != http.StatusAccepted {
		setCookie(w, ticketName, "", -time.Second)
	}
	if status == http.StatusOK {
		setCookie(w, sessionName, key, sessionTTL)
	}
	w.WriteHeader(status)
}

func (p *pairing) authenticate(r *http.Request, socket bool) *session {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	p.expire(now)
	s := p.sessions[cookie(r, sessionName)]
	if s == nil || socket && s.sockets >= 4 {
		return nil
	}
	s.Last = now
	s.Expires = now.Add(sessionTTL)
	if now.Sub(s.saved) > 24*time.Hour {
		s.saved = now
		go func() {
			p.mu.Lock()
			defer p.mu.Unlock()
			_ = p.saveDevices("")
		}()
	}
	if socket {
		s.sockets++
	}
	return s
}

func (p *pairing) watch(w http.ResponseWriter, r *http.Request, s *session) {

	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(128)
	ctx := c.CloseRead(r.Context())
	select {
	case <-s.ctx.Done():
	case <-ctx.Done():
	}
}

func (h handler) serveSession(w http.ResponseWriter, r *http.Request) {
	p := h.pair
	socket := r.URL.Path == "/v1/session" || r.URL.Path == "/v1/chat/stream"
	if !p.validSource(r, socket) {
		w.WriteHeader(403)
		return
	}
	if !p.permit(r.URL.Path == "/v1/pair") {
		w.WriteHeader(429)
		return
	}
	if r.Method == "POST" && r.URL.Path != "/v1/commands" && r.URL.Path != "/v1/workspace" && r.URL.Path != "/v1/push" {
		p.exchange(w, r)
		return
	}
	s := p.authenticate(r, socket)
	if s == nil {
		w.WriteHeader(401)
		return
	}
	switch r.URL.Path {
	case "/v1/tasks":
		s.tasks(w, r)
		return
	case "/v1/push":
		h.push(w, r, s)
		return
	case "/v1/workspace", "/v1/commands", "/v1/options", "/v1/models", "/v1/approval":
		h.control(w, r, s)
		return
	}
	if socket {
		defer func() { p.mu.Lock(); s.sockets--; p.mu.Unlock() }()
	}
	if r.URL.Path == "/v1/session" {
		p.watch(w, r, s)
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stop := context.AfterFunc(s.ctx, cancel)
	defer stop()
	h.read(w, r.WithContext(ctx), s)
}
