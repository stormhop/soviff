package orchestration

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

type Flags map[string]string
type Request struct {
	JSONRPC string `json:"jsonrpc"`
	ID      string `json:"id"`
	Method  string `json:"method"`
	Params  Flags  `json:"params"`
}
type Failure struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (f *Failure) Error() string      { return f.Message }
func Fail(code, message string) error { return &Failure{code, message} }

type Receipt struct {
	OK     bool     `json:"ok"`
	Result any      `json:"result,omitempty"`
	Error  *Failure `json:"error,omitempty"`
	Next   string   `json:"next,omitempty"`
}

func Failed(err error) Receipt {
	var failure *Failure
	if !errors.As(err, &failure) {
		failure = &Failure{"invalid_request", err.Error()}
	}
	next := ""
	switch failure.Code {
	case "runtime_unavailable":
		next = "Open Soviff and run soviff status --json."
	case "agent_readiness", "dispatch_inactive":
		next = "Inspect the dispatch with worker-show before retrying."
	case "answer_conflict":
		next = "Read the existing answer and continue."
	case "stop_unknown":
		next = "Inspect worker-show before taking further action."
	}
	return Receipt{Error: failure, Next: next}
}

type response struct {
	JSONRPC string  `json:"jsonrpc"`
	ID      string  `json:"id"`
	Result  Receipt `json:"result"`
}
type Handle func(context.Context, string, string, Flags) (any, string, error)
type Runtime struct {
	cancel  context.CancelFunc
	Path    string
	command string
	server  *http.Server
	lock    *os.File
	cleanup func()
	mu      sync.Mutex
	callers map[string]string
	tokens  map[string]string
}

func Command() string {
	if s := os.Getenv("SOVIFF_CLI_COMMAND"); s != "" {
		return s
	}
	exe, _ := os.Executable()
	return filepath.Join(filepath.Dir(exe), "soviff")
}
func Listen(state string, handle Handle) (*Runtime, error) {
	path := filepath.Join(state, "runtime.sock")
	cleanup := func() {}
	if len(path) >= 100 {
		dir, err := os.MkdirTemp("/tmp", "hk-runtime-")
		if err != nil {
			return nil, err
		}
		cleanup = func() { os.RemoveAll(dir) }
		if err = os.Symlink(state, filepath.Join(dir, "state")); err != nil {
			cleanup()
			return nil, err
		}
		path = filepath.Join(dir, "state", "runtime.sock")
	}
	lock, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		cleanup()
		return nil, err
	}
	if err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		lock.Close()
		cleanup()
		return nil, err
	}
	if st, e := os.Lstat(path); e == nil && st.Mode()&os.ModeSocket != 0 {
		os.Remove(path)
	}
	l, err := net.Listen("unix", path)
	if err != nil {
		lock.Close()
		cleanup()
		return nil, err
	}
	if err = os.Chmod(path, 0600); err != nil {
		l.Close()
		lock.Close()
		cleanup()
		return nil, err
	}
	r := &Runtime{Path: path, command: Command(), lock: lock, cleanup: cleanup, callers: map[string]string{}, tokens: map[string]string{}}
	ctx, cancel := context.WithCancel(context.Background())
	r.cancel = cancel
	r.server = &http.Server{BaseContext: func(net.Listener) context.Context { return ctx }, ReadHeaderTimeout: 5 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		var req Request
		if q.Method != "POST" || json.NewDecoder(http.MaxBytesReader(w, q.Body, 2<<20)).Decode(&req) != nil || req.JSONRPC != "2.0" {
			http.Error(w, "Invalid request", 400)
			return
		}
		token := strings.TrimPrefix(q.Header.Get("Authorization"), "Bearer ")
		r.mu.Lock()
		caller := r.callers[token]
		r.mu.Unlock()
		var receipt Receipt
		if (token != "" && caller == "") || (caller == "" && req.Method != "status" && !strings.HasPrefix(req.Method, "worktree.")) {
			receipt = Failed(Fail("invalid_caller", "A current chat caller token is required"))
		} else {
			result, next, e := handle(q.Context(), caller, req.Method, req.Params)
			if e != nil {
				receipt = Failed(e)
			} else {
				receipt = Receipt{OK: true, Result: result, Next: next}
			}
		}
		json.NewEncoder(w).Encode(response{"2.0", req.ID, receipt})
	})}
	go r.server.Serve(l)
	return r, nil
}
func (r *Runtime) Environment(thread string) []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.callers, r.tokens[thread])
	token := rand.Text()
	r.tokens[thread] = token
	r.callers[token] = thread
	return []string{"SOVIFF_CLI_COMMAND=" + r.command, "SOVIFF_RUNTIME_SOCKET=" + r.Path, "SOVIFF_CALLER_TOKEN=" + token}
}
func (r *Runtime) Close() {
	r.cancel()
	r.server.Shutdown(context.Background())
	r.lock.Close()
	r.cleanup()
}
func Call(ctx context.Context, path, token, method string, flags Flags) Receipt {
	tr := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", path)
	}}
	defer tr.CloseIdleConnections()
	id := rand.Text()
	b, _ := json.Marshal(Request{"2.0", id, method, flags})
	q, err := http.NewRequestWithContext(ctx, "POST", "http://runtime/rpc", strings.NewReader(string(b)))
	if err != nil {
		return Failed(err)
	}
	if token != "" {
		q.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := (&http.Client{Transport: tr}).Do(q)
	if err != nil {
		return Failed(Fail("runtime_unavailable", fmt.Sprintf("Cannot reach Soviff runtime: %v", err)))
	}
	defer res.Body.Close()
	var reply response
	if err = json.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(&reply); err != nil || reply.ID != id {
		return Failed(Fail("runtime_unavailable", "Invalid runtime response"))
	}
	return reply.Result
}
