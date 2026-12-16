package api

import (
	"context"
	"crypto/rand"
	"errors"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"
)

type eventTransport struct {
	mu      sync.Mutex
	server  *http.Server
	closed  bool
	tickets map[string]time.Time
}

func (a *API) eventURL(origin string) (string, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() != "wails.localhost" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("Expected a native Soviff window")
	}
	s := &a.eventTransport
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return "", errors.New("Event transport closed")
	}
	if s.server == nil {
		l, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			return "", err
		}
		s.tickets = make(map[string]time.Time)
		s.server = &http.Server{Addr: l.Addr().String(), Handler: http.HandlerFunc(a.serveNativeEvents), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second}
		go s.server.Serve(l)
	}
	now := time.Now()
	for ticket, deadline := range s.tickets {
		if !deadline.After(now) {
			delete(s.tickets, ticket)
		}
	}
	if len(s.tickets) >= 64 {
		return "", errors.New("Too many pending subscriptions")
	}
	path := "/events/" + rand.Text()
	s.tickets[origin+path] = now.Add(15 * time.Second)
	return "http://" + s.server.Addr + path, nil
}

func (a *API) serveNativeEvents(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	s := &a.eventTransport
	s.mu.Lock()
	key := origin + r.URL.Path
	valid := !s.closed && s.server != nil && r.Host == s.server.Addr && origin != "" && s.tickets[key].After(time.Now())
	if valid && r.Method == http.MethodGet {
		delete(s.tickets, key)
	}
	s.mu.Unlock()
	if !valid || r.Method != http.MethodGet && r.Method != http.MethodOptions {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Vary", "Origin")
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Methods", "GET")
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	controller := http.NewResponseController(w)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	a.streamEvents(&eventWriter{ResponseWriter: w, controller: controller, cancel: cancel}, r.WithContext(ctx))
}

type eventWriter struct {
	http.ResponseWriter
	controller *http.ResponseController
	cancel     context.CancelFunc
}

func (w *eventWriter) Write(data []byte) (int, error) {
	_ = w.controller.SetWriteDeadline(time.Now().Add(20 * time.Second))
	return w.ResponseWriter.Write(data)
}
func (w *eventWriter) Flush() {
	if err := w.controller.Flush(); err != nil {
		w.cancel()
	}
}

func (s *eventTransport) close() {
	s.mu.Lock()
	s.closed = true
	server := s.server
	s.tickets = nil
	s.mu.Unlock()
	if server != nil {
		_ = server.Close()
	}
}
