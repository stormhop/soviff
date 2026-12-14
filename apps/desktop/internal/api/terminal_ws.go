package api

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
)

type terminalWSState struct {
	mu     sync.Mutex
	server *http.Server
	cancel context.CancelFunc
	ctx    context.Context
	url    string
	token  string
	closed bool
}

type terminalTransportInfo struct {
	URL   string `json:"url"`
	Token string `json:"token"`
}

func allowedTerminalWSOrigin(origin string) bool {
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	host := strings.ToLower(u.Hostname())
	switch scheme {
	case "wails":
		return host == "wails.localhost" || host == "localhost"
	case "http":
		return host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "wails.localhost"
	default:
		return false
	}
}

func (a *API) ensureTerminalWS() (terminalTransportInfo, error) {
	a.termWS.mu.Lock()
	defer a.termWS.mu.Unlock()
	if a.termWS.closed {
		return terminalTransportInfo{}, errors.New("API is closed")
	}
	if a.termWS.server != nil {
		return terminalTransportInfo{URL: a.termWS.url, Token: a.termWS.token}, nil
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return terminalTransportInfo{}, err
	}
	var secret [32]byte
	if _, err := rand.Read(secret[:]); err != nil {
		ln.Close()
		return terminalTransportInfo{}, err
	}
	token := hex.EncodeToString(secret[:])
	wsURL := "ws://" + ln.Addr().String() + "/pty"
	baseCtx, baseCancel := context.WithCancel(context.Background())

	mux := http.NewServeMux()
	mux.HandleFunc("/pty", func(w http.ResponseWriter, r *http.Request) {
		a.serveTerminalWS(baseCtx, w, r, token)
	})
	srv := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	a.termWS.server = srv
	a.termWS.ctx = baseCtx
	a.termWS.cancel = baseCancel
	a.termWS.url = wsURL
	a.termWS.token = token
	go func() { _ = srv.Serve(ln) }()
	return terminalTransportInfo{URL: wsURL, Token: token}, nil
}

func (a *API) closeTerminalWS() {
	a.termWS.mu.Lock()
	a.termWS.closed = true
	srv := a.termWS.server
	cancel := a.termWS.cancel
	a.termWS.server = nil
	a.termWS.cancel = nil
	a.termWS.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if srv != nil {
		_ = srv.Close()
	}
}

func (a *API) serveTerminalWS(baseCtx context.Context, w http.ResponseWriter, r *http.Request, expectedToken string) {
	if !allowedTerminalWSOrigin(r.Header.Get("Origin")) {
		http.Error(w, "Forbidden origin", http.StatusForbidden)
		return
	}
	gotToken := r.URL.Query().Get("token")
	if len(gotToken) != len(expectedToken) || subtle.ConstantTimeCompare([]byte(gotToken), []byte(expectedToken)) != 1 {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	client, err := a.terminals.Connect(r.Context(), a.Store.Dir)
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	a.Harness.watchTerminals(client)

	ptyMux, err := a.terminals.DialMux(r.Context(), a.Store.Dir)
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	defer ptyMux.Close()

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true, // Origin strictly validated above (including wails://)
		CompressionMode:    websocket.CompressionDisabled,
	})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(pty.MaxMuxFrameSize)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stopBase := context.AfterFunc(baseCtx, cancel)
	defer stopBase()

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		defer cancel()
		for {
			raw, err := ptyMux.ReadRawFrame()
			if err != nil {
				return
			}
			if err := conn.Write(ctx, websocket.MessageBinary, raw); err != nil {
				return
			}
		}
	}()

	go func() {
		<-ctx.Done()
		_ = ptyMux.Close()
	}()

	for {
		msgType, raw, err := conn.Read(ctx)
		if err != nil {
			break
		}
		if msgType != websocket.MessageBinary {
			continue
		}
		if _, err := pty.DecodeMuxFrame(raw); err != nil {
			continue
		}
		if err := ptyMux.WriteRawFrame(raw); err != nil {
			break
		}
	}

	cancel()
	_ = ptyMux.Close()
	wg.Wait()
	_ = conn.Close(websocket.StatusNormalClosure, "")
}
