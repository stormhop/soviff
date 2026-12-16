//go:build !windows

package pty

import (
	"bytes"
	"context"
	"syscall"

	"encoding/json"
	"fmt"

	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"

	"testing"
	"time"
)

func TestShellArgsRoundTrip(t *testing.T) {
	for _, args := range [][]string{nil, {}, {"-l"}} {
		data, err := json.Marshal(Request{Spec: Spec{Args: args}})
		if err != nil {
			t.Fatal(err)
		}
		var req Request
		if err := json.Unmarshal(data, &req); err != nil {
			t.Fatal(err)
		}
		if (req.Args == nil) != (args == nil) || !slices.Equal(req.Args, args) {
			t.Fatalf("shell arguments changed from %#v to %#v", args, req.Args)
		}
	}
}

func TestHistoryWrapAndRestore(t *testing.T) {
	s := &session{info: Info{Spec: Spec{ID: "history"}}, history: make([]byte, 8)}
	s.append([]byte("abcd"))
	s.append([]byte("efghij"))
	b, end := s.read(0, 4)
	if string(b) != "cdef" || end != 6 {
		t.Fatal(string(b), end)
	}
	b, end = s.read(end, 8)
	if string(b) != "ghij" || end != 10 {
		t.Fatal(string(b), end)
	}
	d := daemon{sessions: map[string]*session{"history": s}, dir: t.TempDir()}
	d.save()
	d.sessions = map[string]*session{}
	d.restore()
	s = d.sessions["history"]
	b, end = s.read(4, 8)
	if !s.info.Exited || end != 10 || string(b) != "efghij" {
		t.Fatal(s.info, string(b))
	}
}
func TestShellResizeEchoAndExit(t *testing.T) {
	s, e := start(Spec{ID: "echo", Shell: "/bin/sh", Cwd: t.TempDir()}, nil)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(s.stop)
	if e = s.action("resize", "", 93, 32); e != nil {
		t.Fatal(e)
	}
	if e = s.action("input", "stty size; printf 'term=%s\\n' \"$TERM_PROGRAM\"; exit 7\n", 0, 0); e != nil {
		t.Fatal(e)
	}
	select {
	case <-s.done:
	case <-time.After(5 * time.Second):
		t.Fatal("shell did not exit")
	}
	s.Lock()
	defer s.Unlock()
	b, _ := s.read(0, s.used)
	if s.info.Code != 7 || !bytes.Contains(b, []byte("32 93")) || !bytes.Contains(b, []byte("term=Soviff")) {
		t.Fatal(s.info, string(b))
	}
}
func TestDaemonWarmReconnectAndVersion(t *testing.T) {
	state, err := os.MkdirTemp("/tmp", "pty-test-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(state)
	stopped := make(chan error, 1)
	go func() { stopped <- Serve(state) }()
	socket := filepath.Join(state, "ptyd.sock")
	for i := 0; i < 100; i++ {
		if _, err = os.Stat(socket); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	var c, other Client
	req := Request{Spec: Spec{ID: "warm", Shell: "/bin/sh", Cwd: state}}
	if err = c.Call(ctx, state, "open", req, nil); err != nil {
		t.Fatal(err)
	}
	var sessions []Info
	if err = other.Call(ctx, state, "list", req, &sessions); err != nil || len(sessions) != 1 || sessions[0].Exited {
		t.Fatal(sessions, err)
	}
	if err = other.Call(ctx, state, "shutdown", req, nil); err != nil {
		t.Fatal(err)
	}
	if err = <-stopped; err != nil {
		t.Fatal(err)
	}
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("0")) })}
	go srv.Serve(ln)
	defer srv.Close()
	if _, err = other.Connect(ctx, state); err == nil {
		t.Fatal("accepted incompatible protocol")
	}
}

func TestMain(m *testing.M) {
	if len(os.Args) == 3 && (os.Args[1] == "--ptyd" || os.Args[1] == "--previous-ptyd") {
		v := Version
		if os.Args[1] == "--previous-ptyd" {
			v = "previous"
		}
		if err := serveVersion(os.Args[2], v); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	os.Exit(m.Run())
}
func TestLiveProtocolHandover(t *testing.T) {
	state, err := os.MkdirTemp("/tmp", "pty-handover-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(state)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	old := exec.Command(exe, "--previous-ptyd", state)
	old.Stderr = os.Stderr
	if err = old.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { old.Process.Signal(os.Interrupt); old.Wait() }()
	socket := filepath.Join(state, "ptyd.sock")
	for i := 0; i < 100; i++ {
		if _, err = os.Stat(socket); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	h := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}}
	defer h.CloseIdleConnections()
	b, _ := json.Marshal(Request{Spec: Spec{ID: "upgrade", Cwd: state, Shell: "/bin/sh", Command: "export HANDOVER_VALUE=retained; printf 'before=%d\\n' $$"}})
	res, err := h.Post("http://ptyd/open", "application/json", bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	var c Client
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	req := Request{Spec: Spec{ID: "upgrade"}, Data: "printf 'after=%d:%s\\n' $$ \"$HANDOVER_VALUE\"; exit 17\n"}
	if err = c.Call(ctx, state, "input", req, nil); err != nil {
		t.Fatal(err)
	}
	var code int
	if err = c.Call(ctx, state, "wait", req, &code); err != nil || code != 17 {
		t.Fatal(err, code)
	}
	res, err = h.Get("http://ptyd/stream?id=upgrade")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var raw []byte
	for {
		_, b, err := ReadFrame(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		if len(b) == 0 {
			break
		}
		raw = append(raw, b...)
	}
	match := regexp.MustCompile("before=([0-9]+)").FindSubmatch(raw)
	if len(match) != 2 || !bytes.Contains(raw, []byte("after="+string(match[1])+":retained")) {
		t.Fatalf("PTY changed during handover: %q", raw)
	}
}

func TestCloseKillsShellJobGroup(t *testing.T) {
	dir := t.TempDir()
	s, err := start(Spec{ID: "jobs", Cwd: dir, Shell: "/bin/sh", Command: "sh -c 'trap \"\" HUP; echo $$ > child; exec sleep 60' &"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer s.stop()
	var pid int
	for i := 0; i < 200; i++ {
		raw, err := os.ReadFile(filepath.Join(dir, "child"))
		if err == nil {
			fmt.Sscan(string(raw), &pid)
			if pid > 0 {
				break
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	if pid == 0 {
		t.Fatal("background job did not start")
	}
	s.stop()
	for i := 0; i < 100; i++ {
		if syscall.Kill(pid, 0) == syscall.ESRCH {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("shell job survived close")
}

func TestAccountSwitchMovesOnlyObservedForegroundAgent(t *testing.T) {
	dir := t.TempDir()
	change := AccountSwitch{Provider: "claude", Policy: "ask", Binary: "/bin/cat", HomeKey: "CLAUDE_CONFIG_DIR", SystemHome: dir, NewHome: filepath.Join(dir, "new profile"), To: "new"}
	s, err := start(Spec{ID: "account", Cwd: dir, Shell: "/bin/zsh", Args: []string{"-f"}, Command: "/bin/cat", Env: []string{"CLAUDE_CONFIG_DIR=" + dir}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.stop)
	end := time.Now().Add(4 * time.Second)
	var pending *PendingAccountSwitch
	for time.Now().Before(end) && pending == nil {
		time.Sleep(15 * time.Millisecond)
		pending = s.noteAccountSwitch(change)
	}
	if pending == nil || pending.Resumable {
		t.Fatalf("unrecognized foreground: %+v", pending)
	}
	intermediate := change
	intermediate.From, intermediate.To = change.To, "third"
	if next := s.noteAccountSwitch(intermediate); next == nil || next.PID != pending.PID || next.Account != "third" {
		t.Fatal("terminal lost the switch after a second account selection", next)
	}
	if err := s.resumeWithAccount(pending.PID, pending.Account, -1); err == nil {
		t.Fatal("accepted the superseded intermediate account")
	}
	if next := s.noteAccountSwitch(change); next == nil || next.Account != pending.Account {
		t.Fatal("terminal lost the latest account selection", next)
	}
	if err := s.resumeWithAccount(pending.PID, "other", -1); err == nil {
		t.Fatal("accepted obsolete switch")
	}
	if err := s.resumeWithAccount(pending.PID, pending.Account, 999999); err == nil {
		t.Fatal("ignored new activity")
	}
	if err := s.resumeWithAccount(pending.PID, pending.Account, -1); err != nil {
		t.Fatal(err)
	}
	change.From, change.To = "new", "next"
	change.OldHome = change.NewHome
	for time.Now().Before(end) {
		time.Sleep(15 * time.Millisecond)
		if next := s.noteAccountSwitch(change); next != nil && next.PID != pending.PID {
			return
		}
	}
	t.Fatal("the selected account did not restart in the original shell")
}
