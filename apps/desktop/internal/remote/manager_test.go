package remote

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == "tunnel" {
		if os.Getenv("TUNNEL_TOKEN") != "" || os.Getenv("HOME") == "" {
			os.Exit(1)
		}
		if _, err := os.Stat(filepath.Join(os.Getenv("HOME"), ".cloudflared", "config.yml")); !os.IsNotExist(err) {
			os.Exit(2)
		}
		listener, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			os.Exit(3)
		}
		fmt.Println(listener.Addr().String())
		time.Sleep(20 * time.Second)
		return
	}
	if Connector(os.Args[1:]) {
		return
	}
	os.Exit(m.Run())
}

func testManager(db *store.Store) *Manager {
	m := NewManager(db, nil, nil, nil, nil, Source{})
	m.client = "tunnel"
	m.prepare = func(context.Context, func(int)) (string, error) { return "test", nil }
	return m
}

func waitState(t *testing.T, m *Manager, want string, limit time.Duration) panel {
	t.Helper()
	until := time.Now().Add(limit)
	for {
		s, err := m.command(t.Context(), "status", "")
		if err != nil {
			t.Fatal(err)
		}
		if s.State == want {
			return s
		}
		if s.State == "failed" || time.Now().After(until) {
			t.Fatalf("expected %s, got %s (%s)", want, s.State, s.Failure)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func checkClosed(t *testing.T, addr string) {
	t.Helper()
	if conn, err := net.DialTimeout("tcp", addr, time.Second); err == nil {
		conn.Close()
		t.Fatal("remote port left open")
	}
}

func TestQuickTunnelLive(t *testing.T) {
	if os.Getenv("SOVIFF_REMOTE_LIVE_TEST") != "1" {
		t.Skip("requires temporary public tunnel")
	}
	db := database(t)
	m := NewManager(db, nil, nil, nil, nil, Source{})
	defer m.Close()
	started := time.Now()
	m.start()
	state := waitState(t, m, "ready", 140*time.Second)
	t.Logf("HTTPS readiness in %v", time.Since(started).Round(time.Millisecond))
	if !quickURL.MatchString(state.Origin) {
		t.Fatal("unexpected address")
	}
	if state, err := m.command(t.Context(), "issue", "a"); err != nil || state.Invite == nil || state.Invite.Image == "" {
		t.Fatal("missing verified QR", err)
	}
	m.mu.Lock()
	addr := m.current.server.addr
	m.mu.Unlock()
	m.stop(false)
	checkClosed(t, addr)
	waitState(t, m, "off", time.Second)
}

func TestTunnelLifecycle(t *testing.T) {
	db := database(t)
	m := testManager(db)
	defer m.Close()
	var count atomic.Int32
	var healthy atomic.Bool
	m.probe = func(context.Context, string, string) bool { return healthy.Load() }
	change := make(chan string)
	m.connect = func(ctx context.Context, _, _ string, origins chan<- string) error {
		count.Add(1)
		for {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case address := <-change:
				if address == "" {
					return errors.New("offline")
				}
				select {
				case origins <- address:
				case <-ctx.Done():
					return ctx.Err()
				}
			}
		}
	}
	m.start()
	m.start()
	if _, err := m.command(t.Context(), "issue", "a"); err == nil {
		t.Fatal("QR before ready")
	}
	if s, err := m.command(t.Context(), "status", ""); err != nil || s.Pairable || s.Client != "" {
		t.Fatal("pairing offered before the tunnel has an address")
	}
	healthy.Store(true)
	change <- "https://one.trycloudflare.com"
	if s := waitState(t, m, "ready", time.Second); !s.Pairable || s.Client != s.Origin {
		t.Fatal("pairing not offered on a ready tunnel")
	}
	if count.Load() != 1 {
		t.Fatal("duplicate tunnel")
	}
	m.mu.Lock()
	old := m.current.server.pair.Load()
	addr := m.current.server.addr
	m.mu.Unlock()
	i, err := m.command(t.Context(), "issue", "a")
	if err != nil {
		t.Fatal(err)
	}
	ticket, _, err := old.claim(i.Invite.secret, "browser")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, old, "approve", old.invite.ID)
	key, code := old.finish(ticket)
	if code != 200 {
		t.Fatal("session")
	}
	session := old.sessions[key]
	change <- "https://two.trycloudflare.com"
	select {
	case <-session.ctx.Done():
		t.Fatal("device lost after address change")
	case <-time.After(100 * time.Millisecond):
	}
	state := waitState(t, m, "ready", time.Second)
	if state.Origin != "https://two.trycloudflare.com" || len(state.Devices) != 1 {
		t.Fatal("address change")
	}
	healthy.Store(false)
	if _, err := m.command(t.Context(), "issue", "a"); err == nil {
		t.Fatal("QR during outage")
	}
	change <- ""
	waitState(t, m, "failed", time.Second)
	checkClosed(t, addr)
	if _, err := db.SetThreadStatus("chat-a", model.ThreadRunning); err != nil {
		t.Fatal(err)
	}
	healthy.Store(true)
	m.start()
	change <- "https://three.trycloudflare.com"
	waitState(t, m, "ready", time.Second)
	m.stop(false)
	m.stop(false)
	waitState(t, m, "off", time.Second)
	if count.Load() != 2 {
		t.Fatal(count.Load())
	}
	m.start()
	m.Close()
	m.start()
	waitState(t, m, "off", time.Second)
}

func TestConnectorParentPipe(t *testing.T) {
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	name := "cloudflared"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	binary, err := os.ReadFile(self)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, name), binary, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, ".cloudflared"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".cloudflared", "config.yml"), []byte("tunnel: existing"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", dir)
	t.Setenv("PATH", dir)
	t.Setenv("TUNNEL_TOKEN", "test")
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, self, "--remote-connector", "127.0.0.1:55555", filepath.Join(dir, name))
	input, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	output, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	line, err := bufio.NewReader(output).ReadString('\n')
	input.Close()
	if e := cmd.Wait(); e != nil {
		t.Fatal(e)
	}
	if err != nil {
		t.Fatal(err)
	}
	checkClosed(t, strings.TrimSpace(line))
}

func TestTemporaryOutage(t *testing.T) {
	m := testManager(database(t))
	defer m.Close()
	m.probeInterval = 10 * time.Millisecond
	m.retryInterval = 10 * time.Millisecond
	var available atomic.Bool
	available.Store(true)
	m.probe = func(context.Context, string, string) bool { return available.Load() }
	m.connect = func(ctx context.Context, _, _ string, ch chan<- string) error {
		select {
		case ch <- "https://temporary.trycloudflare.com":
		case <-ctx.Done():
		}
		<-ctx.Done()
		return ctx.Err()
	}
	m.start()
	waitState(t, m, "ready", time.Second)
	if _, err := m.command(t.Context(), "issue", "a"); err != nil {
		t.Fatal(err)
	}
	available.Store(false)
	waitState(t, m, "lost", time.Second)
	available.Store(true)
	s := waitState(t, m, "ready", time.Second)
	if s.Invite != nil {
		t.Fatal("stale QR after outage")
	}
	if _, err := m.command(t.Context(), "issue", "a"); err != nil {
		t.Fatal(err)
	}
}

func TestFailedTunnelStart(t *testing.T) {
	db := database(t)
	for _, failure := range []string{"missing", "timeout"} {
		t.Run(failure, func(t *testing.T) {
			m := testManager(db)
			defer m.Close()
			m.startupTimeout = 100 * time.Millisecond
			addr := make(chan string, 1)
			m.connect = func(ctx context.Context, _, address string, _ chan<- string) error {
				addr <- address
				if failure == "missing" {
					return errMissing
				}
				<-ctx.Done()
				return ctx.Err()
			}
			m.start()
			s := waitState(t, m, "failed", time.Second)
			if s.Failure != failure {
				t.Fatal(s.Failure)
			}
			checkClosed(t, <-addr)
		})
	}
}

func TestQuickTunnelAddress(t *testing.T) {
	for _, line := range []string{"http://test.trycloudflare.com", "https://x.trycloudflare.com.example.org", "https://x.trycloudflare.com/path", "https://api.trycloudflare.com:443", "https://other.example"} {
		if quickURL.MatchString(line) {
			t.Fatal(line)
		}
	}
	if !quickURL.MatchString("INF |   https://blue-test-one.trycloudflare.com  |") {
		t.Fatal("cloudflared address missed")
	}
}
