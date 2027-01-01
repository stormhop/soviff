package remote

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

type Server struct {
	shared  bool
	cancel  context.CancelFunc
	stopped chan struct{}
	http    *http.Server
	addr    string
	pair    atomic.Pointer[pairing]
	proof   string
}

func StartIfRequested(args []string, db *store.Store, reader fs.FS) (*Server, error) {
	if len(args) != 1 || args[0] != "--remote" {
		return nil, nil
	}
	if db == nil {
		return nil, errors.New("remote store unavailable")
	}
	return listen(db, os.Getenv("SOVIFF_REMOTE_ORIGIN"), reader)
}

func listen(db *store.Store, origin string, reader fs.FS) (*Server, error) {
	var pair *pairing
	if origin != "" {
		var err error
		pair, err = newPairing(db, origin)
		if err != nil {
			return nil, err
		}
	}
	port := "0"
	if origin != "" && os.Getenv("SOVIFF_REMOTE_PORT") != "" {
		port = os.Getenv("SOVIFF_REMOTE_PORT")
		n, err := strconv.ParseUint(port, 10, 16)
		if err != nil || n == 0 {
			return nil, errors.New("invalid Remote port")
		}
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:"+port)
	if err != nil {
		return nil, err
	}
	server := &Server{stopped: make(chan struct{}), addr: listener.Addr().String(), proof: rand.Text()}
	server.pair.Store(pair)
	srv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := handler{reader: reader, db: db, pair: server.pair.Load(), host: server.addr, proof: server.proof}
			h.public(w, r)
		}),
		ErrorLog:          log.New(io.Discard, "", 0),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    16384,
	}
	ctx, cancel := context.WithCancel(context.Background())
	server.cancel = cancel
	srv.BaseContext = func(net.Listener) context.Context { return ctx }
	server.http = srv
	go func() {
		defer close(server.stopped)
		if err := srv.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("remote listener: %v", err)
		}
	}()
	return server, nil
}

func (s *Server) Addr() string { return s.addr }
func (s *Server) Close() error {
	s.cancel()
	if pair := s.pair.Swap(nil); pair != nil && !s.shared {
		pair.close()
	}
	err := s.http.Close()
	<-s.stopped
	return err
}

type handler struct {
	reader fs.FS
	db     *store.Store
	pair   *pairing
	host   string
	proof  string
}

func (h handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	if h.pair != nil && "https://"+r.Host != h.pair.origin || h.pair == nil && r.Host != h.host {
		w.WriteHeader(403)
		return
	}
	w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; manifest-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss://"+r.Host+"; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
	if r.URL.RawPath != "" || r.URL.IsAbs() {
		w.WriteHeader(404)
		return
	}
	switch r.Method + " " + r.URL.Path {
	case "GET /v1/health":
		if h.pair == nil || h.proof == "" {
			w.WriteHeader(404)
			return
		}
		io.WriteString(w, h.proof)
		return
	case "GET /reader.js", "GET /terminal-engine.js", "GET /reader.css", "GET /rolldown-runtime.js", "GET /use-translate.js", "GET /scan.js", "GET /voice.js", "GET /engine.worker.js", "GET /capture-worklet.js", "GET /manifest.webmanifest", "GET /icon-192.png", "GET /icon-512.png", "GET /icon-maskable.png":
		if h.reader == nil {
			w.WriteHeader(404)
			return
		}
		if r.URL.Path == "/reader.js" || r.URL.Path == "/terminal-engine.js" {
			w.Header().Set("Vary", "Accept-Encoding")
			for _, coding := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
				if strings.EqualFold(strings.TrimSpace(coding), "gzip") {
					w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
					w.Header().Set("Content-Encoding", "gzip")
					http.ServeFileFS(w, r, h.reader, r.URL.Path[1:]+".gz")
					return
				}
			}
		}
		http.ServeFileFS(w, r, h.reader, r.URL.Path[1:])
		return
	case "GET /", "GET /pair.js", "GET /secure.js", "GET /pair.css", "GET /stream.js", "GET /delta.js":
		servePage(w, r)
		return
	case "POST /v1/pair", "POST /v1/pair/finish":
		if h.pair == nil {
			w.WriteHeader(503)
			return
		}
	case "GET /v1/push", "POST /v1/push", "GET /v1/tasks", "POST /v1/workspace", "POST /v1/commands", "GET /v1/commands", "GET /v1/approval", "GET /v1/options", "GET /v1/models", "GET /v1/chats", "GET /v1/chat/history", "GET /v1/chat/output", "GET /v1/chat/snapshot", "GET /v1/chat/stream", "GET /v1/chat/status", "GET /v1/chat/events", "GET /v1/session":
		if h.pair == nil {
			w.WriteHeader(401)
			return
		}
	default:
		w.WriteHeader(404)
		return
	}
	h.serveSession(w, r)
}

func (h handler) read(w http.ResponseWriter, r *http.Request, session *session) {
	grants := Grants{session.Project: Read}
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	path := r.URL.Path
	for name, values := range q {
		allowed := name == "project" || name == "thread" || name == "since" && (path == "/v1/chat/events" || path == "/v1/chat/stream") || name == "before" && path == "/v1/chat/history" || name == "item" && path == "/v1/chat/output"
		if len(values) != 1 || !allowed || path == "/v1/chats" {
			w.WriteHeader(400)
			return
		}
	}
	s := scope{db: h.db, project: q.Get("project"), thread: q.Get("thread")}
	var result any
	if path == "/v1/chats" {
		var project store.ReaderProject
		project, err = h.db.ReaderProject(r.Context(), session.Project)
		var terms []TerminalRef
		if session.Project == store.ApplicationScope && session.TerminalKey == allTerminals {
			terms, _ = h.pair.terminals(session.Project)
		}
		result = struct {
			Terminals []TerminalRef `json:"terminals,omitempty"`
			store.ReaderProject
			FileAccess
			Terminal *TerminalRef `json:"terminal,omitempty"`
			Control  bool         `json:"control"`
			Approve  bool         `json:"approve"`
			Session  string       `json:"session"`
		}{terms, project, session.FileAccess, session.Terminal, session.can(ControlAgent), session.can(Approve), session.streamID}
	} else if path == "/v1/chat/history" || path == "/v1/chat/output" {
		if !grants.allows(s.project, Read) || s.thread == "" {
			w.WriteHeader(403)
			return
		}
		if path == "/v1/chat/history" {
			if q.Get("before") == "" {
				w.WriteHeader(400)
				return
			}
			result, err = h.db.ReaderHistory(r.Context(), s.project, s.thread, q.Get("before"))
		} else {
			result, err = h.db.ReaderOutput(r.Context(), s.project, s.thread, q.Get("item"))
		}
	} else if path == "/v1/chat/events" || path == "/v1/chat/stream" {
		var since uint64
		if q.Has("since") {
			since, err = strconv.ParseUint(q.Get("since"), 10, 63)
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
		}
		if r.URL.Path == "/v1/chat/stream" {
			if _, err = s.status(r.Context(), grants); err == nil {
				s.stream(w, r, session, since)
				return
			}
		} else {
			result, err = s.replay(r.Context(), grants, since)
		}
	} else if r.URL.Path == "/v1/chat/snapshot" {
		var update store.ChatSync
		update, err = s.sync(r.Context(), grants, 0)
		result = frame{ChatSync: update, Session: session.streamID}
	} else {
		status, e := s.status(r.Context(), grants)
		err = e
		result = map[string]string{"status": string(status)}
	}
	if errors.Is(err, errDenied) || errors.Is(err, sql.ErrNoRows) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if r.Context().Err() == nil {
		json.NewEncoder(w).Encode(result)
	}
}
