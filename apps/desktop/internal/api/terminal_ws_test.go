package api

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestAllowedTerminalWSOrigin(t *testing.T) {
	allowed := []string{
		"",
		"wails://wails.localhost",
		"wails://wails.localhost/",
		"http://127.0.0.1:7421",
		"http://localhost:5173",
		"http://[::1]:5173",
	}
	for _, o := range allowed {
		if !allowedTerminalWSOrigin(o) {
			t.Errorf("expected origin %q to be allowed", o)
		}
	}
	denied := []string{
		"https://evil.example",
		"http://192.168.1.10:5173",
		"http://localhost.evil.com",
		"javascript:alert(1)",
	}
	for _, o := range denied {
		if allowedTerminalWSOrigin(o) {
			t.Errorf("expected origin %q to be denied", o)
		}
	}
}

func TestTerminalWSAuthAndRoundTrip(t *testing.T) {
	state, err := os.MkdirTemp(testcli.ShortTempDir(), "soviff-ws-test-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(state)

	store := &Store{Dir: state}
	harness := NewHarness(store)
	defer harness.Close()
	a := &API{Store: store, Harness: harness}
	defer a.Close()
	defer func() { _ = a.QuitTerminals(context.Background()) }()

	// Request transport info via HTTP API.
	req := httptest.NewRequest("POST", "/api/pty/transport", bytes.NewReader([]byte("{}")))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	a.terminalHTTP(rec, req, "transport")
	if rec.Code != 200 {
		t.Fatalf("transport returned %d: %s", rec.Code, rec.Body.String())
	}
	var info terminalTransportInfo
	if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
		t.Fatal(err)
	}
	if info.URL == "" || len(info.Token) < 32 {
		t.Fatalf("unexpected transport info: %+v", info)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// Wrong token must be rejected with 401.
	_, resp, err := websocket.Dial(ctx, info.URL+"?token=badtoken", nil)
	if err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for bad token, got err=%v resp=%v", err, resp)
	}

	// Disallowed origin must be rejected with 403.
	_, resp, err = websocket.Dial(ctx, info.URL+"?token="+info.Token, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{"https://evil.example"}},
	})
	if err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for evil origin, got err=%v resp=%v", err, resp)
	}

	// Open a PTY directly in ptyd for this state dir.
	shell, args, script := "/bin/sh", []string(nil), "printf 'WS_BINARY_OK\\n'; exit 5\n"
	if runtime.GOOS == "windows" {
		shell, args, script = os.Getenv("COMSPEC"), []string{"/d", "/q"}, "echo WS_BINARY_OK\r\nexit 5\r\n"
	}
	if err := a.terminals.Call(ctx, state, "open", pty.Request{
		Spec: pty.Spec{ID: "ws1", Shell: shell, Args: args, Cwd: state},
	}, nil); err != nil {
		t.Fatal(err)
	}

	// Connect with valid token + Wails origin.
	conn, _, err := websocket.Dial(ctx, info.URL+"?token="+info.Token, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{"wails://wails.localhost"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()

	var attach [13]byte
	binary.BigEndian.PutUint16(attach[8:10], 80)
	binary.BigEndian.PutUint16(attach[10:12], 24)
	attach[12] = 1
	raw, _ := pty.EncodeMuxFrame(pty.FrameAttach, "ws1", attach[:])
	if err := conn.Write(ctx, websocket.MessageBinary, raw); err != nil {
		t.Fatal(err)
	}

	cmd := []byte(script)
	in := make([]byte, 4+len(cmd))
	binary.BigEndian.PutUint32(in[0:4], 1)
	copy(in[4:], cmd)
	raw, _ = pty.EncodeMuxFrame(pty.FrameInput, "ws1", in)
	if err := conn.Write(ctx, websocket.MessageBinary, raw); err != nil {
		t.Fatal(err)
	}

	var out bytes.Buffer
	exitCode := -1
	for {
		typ, msg, err := conn.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if typ != websocket.MessageBinary {
			t.Fatalf("expected binary message, got %v", typ)
		}
		f, err := pty.DecodeMuxFrame(msg)
		if err != nil {
			t.Fatal(err)
		}
		if f.Type == pty.FrameOutput {
			out.Write(f.Payload[8:])
		} else if f.Type == pty.FrameExited {
			exitCode = int(int32(binary.BigEndian.Uint32(f.Payload[:4])))
			break
		}
	}
	if exitCode != 5 || !bytes.Contains(out.Bytes(), []byte("WS_BINARY_OK")) {
		t.Fatalf("unexpected WS output=%q exit=%d", out.String(), exitCode)
	}
}
