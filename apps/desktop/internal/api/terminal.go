package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/dirlink"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"net/http"
	"net/http/httputil"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

func (a *API) terminalHTTP(w http.ResponseWriter, r *http.Request, op string) {
	fail := func(err error) {
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
	}
	if op == "stream" {
		if r.Method != "GET" {
			fail(errors.New("GET required"))
			return
		}
	} else if r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" {
		fail(errors.New("JSON POST required"))
		return
	}
	switch op {
	case "open", "stream", "transport", "close", "restart", "resume-with-account", "kill-all", "input", "resize", "list":
	default:
		http.NotFound(w, r)
		return
	}
	if op == "transport" {
		info, err := a.ensureTerminalWS()
		if err != nil {
			fail(err)
			return
		}
		json.NewEncoder(w).Encode(info)
		return
	}
	if op == "list" && !a.hasTerminals() {
		json.NewEncoder(w).Encode([]pty.Info{})
		return
	}
	if op == "kill-all" {
		if err := a.killTerminals(r.Context(), "kill-all"); err != nil {
			fail(err)
			return
		}
		json.NewEncoder(w).Encode(true)
		return
	}
	var b bytes.Buffer
	if op != "stream" {
		var req pty.Request
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&req); err != nil {
			fail(err)
			return
		}
		req.AccountChange = nil
		req.Script = ""
		req.Log = ""
		req.Env = nil
		if op == "open" || op == "restart" {
			a.Harness.removalMu.Lock()
			defer a.Harness.removalMu.Unlock()
		}
		if op == "open" {
			ws, err := a.Harness.availableWorkspace(req.WorkspaceID)
			if err != nil {
				fail(err)
				return
			}
			if req.ID == "" {
				req.ID = uuid.NewString()
			}
			if req.Cwd == "" {
				req.Cwd = ws.Path
			} else {
				path := req.Cwd
				if !filepath.IsAbs(path) {
					path = filepath.Join(ws.Path, path)
				}
				path, err := dirlink.Resolve(path)
				root, rootErr := dirlink.Resolve(ws.Path)
				if err != nil || rootErr != nil || path != root && !strings.HasPrefix(path, root+string(filepath.Separator)) {
					fail(errors.New("Invalid terminal directory"))
					return
				}
				req.Cwd = path
			}
			settings, err := a.GetSettings()
			if err != nil {
				fail(err)
				return
			}
			req.Args, _ = terminalShellArguments(settings.TerminalShellArgs)
			req.Shell = settings.TerminalShell
			req.Limit = settings.TerminalLimit
			req.Scrollback = settings.TerminalScrollback
			if req.ForkChatID != "" {
				if err := a.Harness.prepareChatTerminal(&req); err != nil {
					fail(err)
					return
				}
			}
			req.Env = append(req.Env, managedPathEnvironment(os.Getenv("PATH"), a.Harness.managedCLIPath())...)
		}
		json.NewEncoder(&b).Encode(req)
	}
	client, err := a.terminals.Connect(r.Context(), a.Store.Dir)
	if err != nil {
		fail(err)
		return
	}
	a.Harness.watchTerminals(client)
	if op == "stream" {
		a.terminalStream(w, r, client)
		return
	}
	proxy := httputil.ReverseProxy{Transport: client.Transport, FlushInterval: -1, Rewrite: func(p *httputil.ProxyRequest) {
		p.Out.URL.Scheme = "http"
		p.Out.URL.Host = "ptyd"
		p.Out.URL.Path = "/" + op
		p.Out.Host = "ptyd"

		newReq, _ := http.NewRequest("POST", "http://ptyd", &b)
		p.Out.Body = newReq.Body
		p.Out.ContentLength = newReq.ContentLength

	}}
	proxy.ServeHTTP(w, r)
}

func (h *Harness) prepareChatTerminal(req *pty.Request) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed || h.db == nil {
		return errors.New("Chat is unavailable")
	}
	t, err := h.db.ThreadMetadata(req.ForkChatID)
	if err != nil {
		return err
	}
	if t.WorkspaceID != req.WorkspaceID || t.RemoteID == "" || strings.HasPrefix(t.RemoteID, "-") || h.active[t.ID] != nil {
		return errors.New("This chat is unavailable for terminal continuation")
	}
	entry, ok := h.findProviderLocked(t.Provider)
	if !ok || (entry.Kind != "codex" && entry.Kind != "claude") {
		return errors.New("This agent cannot continue a chat in a terminal")
	}
	binary, err := h.agentExecutable(entry)
	if err != nil {
		return err
	}
	account, _, err := h.db.GetSetting("thread-account/" + t.ID + "/" + entry.Kind)
	if err != nil {
		return err
	}
	if account != "" {
		path, key, err := accounts.Path(h.store.Dir, entry.Kind, account)
		if err != nil {
			return err
		}
		req.Env = []string{key + "=" + path}
	}
	if entry.Kind == "claude" && h.cliRuntime.Owns(binary) {
		req.Env = append(req.Env, "DISABLE_AUTOUPDATER=1")
	}
	req.Shell = binary
	req.Command = ""
	req.Args = []string{"fork", t.RemoteID}
	if entry.Kind == "claude" {
		req.Args = []string{"--resume", t.RemoteID, "--fork-session"}
	} else {
		if h.cliRuntime.Owns(binary) {
			req.Args = append([]string{"-c", "check_for_update_on_startup=false"}, req.Args...)
		}
		if err = h.checkChatTrust(entry, t.Repo, threadWorkspace(t), h.appSettingsLocked().AgentWorkspaceTrustEnabled); err == nil {
			req.Args = append([]string{"-c", provider.CodexFolderTrustOverride(threadWorkspace(t))}, req.Args...)
		} else if !errors.Is(err, errAgentFolderTrustRequired) {
			return err
		}
	}
	if runtime.GOOS == "windows" {
		cmd := provider.Command(binary, req.Args...)
		if cmd.Err != nil {
			return cmd.Err
		}
		req.Shell, req.Args = cmd.Path, cmd.Args[1:]
	}
	return nil
}

func (a *API) QuitTerminals(ctx context.Context) error {
	return a.killTerminals(ctx, "shutdown")
}
func (a *API) killTerminals(ctx context.Context, op string) error {
	if a.hasTerminals() {
		if err := a.terminals.Call(ctx, a.Store.Dir, op, pty.Request{}, nil); err != nil {
			return err
		}
	}
	return a.Harness.DB().RemoveTerminalTabs()
}

func (h *Harness) watchTerminals(client *http.Client) {
	h.terminalWatch.Do(func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if h.closed {
			return
		}
		h.wg.Add(1)
		go func() {
			defer h.wg.Done()
			since := time.Now().Add(-time.Second).UnixNano()
			for h.ctx.Err() == nil {
				req, _ := http.NewRequestWithContext(h.ctx, "GET", "http://ptyd/events?since="+strconv.FormatInt(since, 10), nil)
				res, err := client.Do(req)
				if err == nil {
					decoder := json.NewDecoder(res.Body)
					for {
						var e pty.Event
						if decoder.Decode(&e) != nil {
							break
						}
						if e.Kind == "pty.account-switch" || e.Kind == "pty.bell" || e.Kind == "pty.exited" || e.Kind == "pty.title" {
							h.db.TerminalEvent(e.Kind, e)
						}
						since = e.Seq
					}
					res.Body.Close()
				}
				select {
				case <-h.ctx.Done():
					return
				case <-time.After(time.Second):
				}
			}
		}()
	})
}

func (a *API) terminalStream(w http.ResponseWriter, r *http.Request, client *http.Client) {
	q := r.URL.Query()
	if last := r.Header.Get("Last-Event-ID"); last != "" {
		q.Set("since", last)
	}
	req, _ := http.NewRequestWithContext(r.Context(), "GET", "http://ptyd/stream?"+q.Encode(), nil)
	res, err := client.Do(req)
	if err != nil {
		http.Error(w, err.Error(), 503)
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		http.Error(w, "Terminal unavailable", res.StatusCode)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	fmt.Fprint(w, ": ready\n\n")
	flush := http.NewResponseController(w)
	flush.Flush()
	for {
		end, data, err := pty.ReadFrame(res.Body)
		if err != nil {
			return
		}
		if len(data) == 0 {
			fmt.Fprintf(w, "event: exited\ndata: %d\n\n", end)
			return
		}
		if _, err = fmt.Fprintf(w, "id: %d\ndata: %s\n\n", end, base64.StdEncoding.EncodeToString(data)); err != nil {
			return
		}
		if flush.Flush() != nil {
			return
		}
	}
}

func (a *API) hasTerminals() bool {
	return pty.DaemonAvailable(a.Store.Dir)
}
