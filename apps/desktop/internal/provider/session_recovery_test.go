package provider

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"

	acp "github.com/coder/acp-go-sdk"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestCodexSessionWithExitedProcessIsNotReused(t *testing.T) {
	alive := &codexAppSession{processDone: make(chan struct{}), readerDone: make(chan struct{})}
	if !alive.reusable(SessionConfig{}) {
		t.Fatal("a live app-server should be reusable")
	}
	dead := &codexAppSession{processDone: make(chan struct{}), readerDone: make(chan struct{})}
	close(dead.readerDone)
	close(dead.processDone)
	if dead.reusable(SessionConfig{}) {
		t.Fatal("an app-server that exited while idle was offered for the next turn")
	}
}

func TestCodexIgnoresCompletionOfAnotherTurn(t *testing.T) {
	done := make(chan error, 1)
	s := &codexAppSession{remoteTurnID: "current", turnDone: done, activeTurnID: "local", sink: newRecordingSink()}
	s.handleNotification(rpcEnvelope{Method: "turn/completed", Params: json.RawMessage(`{"turn":{"id":"previous","status":"interrupted"}}`)})
	select {
	case err := <-done:
		t.Fatalf("a late completion of the previous turn ended the current one: %v", err)
	default:
	}
	s.handleNotification(rpcEnvelope{Method: "turn/completed", Params: json.RawMessage(`{"turn":{"id":"current","status":"completed"}}`)})
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	default:
		t.Fatal("the current turn did not complete")
	}
}

func TestCodexRetryNoticeTracksReconnects(t *testing.T) {
	sink := newRecordingSink()
	s := &codexAppSession{activeTurnID: "turn", sink: sink}
	for range 2 {
		s.handleNotification(rpcEnvelope{Method: "error", Params: json.RawMessage(`{"willRetry":true,"error":{"message":"stream disconnected before completion"}}`)})
	}
	sink.mu.Lock()
	defer sink.mu.Unlock()
	if len(sink.errors) != 0 || len(sink.completed) != 2 || sink.completed[0].ID != sink.completed[1].ID {
		t.Fatalf("expected one updated retry notice and no error, got errors=%v items=%+v", sink.errors, sink.completed)
	}
	var st model.StatusPayload
	_ = json.Unmarshal(sink.completed[1].Payload, &st)
	if st.Kind != "retry" || !strings.HasPrefix(st.Detail, "attempt 2 · stream disconnected") {
		t.Fatalf("unexpected notice %+v", st)
	}
}

func TestClaudeAPIRetryFramesBecomeOneNoticePerRetrySequence(t *testing.T) {
	sink := newRecordingSink()
	turn := newClaudeTurn(&claudeSession{sink: sink}, "turn")
	frames := []string{
		`{"type":"system","subtype":"api_retry","attempt":1,"max_retries":10,"error_status":529,"error":"overloaded_error"}`,
		`{"type":"system","subtype":"api_retry","attempt":2,"max_retries":10,"error_status":529,"error":"overloaded_error"}`,
		`{"type":"system","subtype":"api_retry","attempt":1,"max_retries":10,"error":"connection_error"}`,
	}
	for _, raw := range frames {
		var f claudeFrame
		if err := json.Unmarshal([]byte(raw), &f); err != nil {
			t.Fatal(err)
		}
		if done, err := turn.handle(f); done || err != nil {
			t.Fatalf("a retry frame ended the turn: %v %v", done, err)
		}
	}
	sink.mu.Lock()
	defer sink.mu.Unlock()
	if len(sink.completed) != 3 || sink.completed[0].ID != sink.completed[1].ID || sink.completed[1].ID == sink.completed[2].ID {
		t.Fatalf("unexpected notices %+v", sink.completed)
	}
	var st model.StatusPayload
	_ = json.Unmarshal(sink.completed[1].Payload, &st)
	if st.Detail != "attempt 2 of 10 · overloaded error (HTTP 529)" {
		t.Fatalf("unexpected detail %q", st.Detail)
	}
}

func TestReadLinesSkipsOversizedLines(t *testing.T) {
	input := `{"a":1}` + "\n" + strings.Repeat("x", 200) + "\n" + `{"b":2}`
	var got []string
	if err := readLines(strings.NewReader(input), 64, func(line []byte) { got = append(got, strings.TrimSpace(string(line))) }); err != nil {
		t.Fatal(err)
	}
	if strings.Join(got, ",") != `{"a":1},{"b":2}` {
		t.Fatalf("unexpected lines %q", got)
	}
	failing := errors.New("pipe closed")
	if err := readLines(&errReader{err: failing}, 64, func([]byte) {}); !errors.Is(err, failing) {
		t.Fatalf("expected the reader error, got %v", err)
	}
}

type errReader struct{ err error }

func (r *errReader) Read([]byte) (int, error) { return 0, r.err }

func TestACPBusyPromptIsRecognised(t *testing.T) {
	busy := acp.NewRequestError(-32003, "Session busy", map[string]string{"reason": "session_busy"})
	if !acpSessionBusy(fmt.Errorf("prompt: %w", busy)) {
		t.Fatal("a busy session was not recognised")
	}
	if acpSessionBusy(acp.NewRequestError(-32003, "Denied", map[string]string{"reason": "forbidden"})) {
		t.Fatal("another -32003 reason was treated as busy")
	}
}

func TestACPErrorsAreReadable(t *testing.T) {
	in, out := io.Pipe()
	s := &acpSession{cfg: SessionConfig{ProviderName: "Antigravity"}}
	s.conn = acp.NewClientSideConnection(s, io.Discard, in)
	err := s.turnError(context.Background(), acp.NewRequestError(-32603, "Internal error", map[string]string{"details": "model quota exhausted"}))
	if err.Error() != "Internal error: model quota exhausted" {
		t.Fatalf("unexpected error %q", err)
	}
	s.stderr.WriteString("panic: out of memory\n")
	_ = out.Close()
	<-s.conn.Done()
	err = s.turnError(context.Background(), errors.New(`{"code":-32603,"message":"Internal error","data":{"error":"peer disconnected before response"}}`))
	if err.Error() != "Antigravity process exited unexpectedly: panic: out of memory" {
		t.Fatalf("unexpected error %q", err)
	}
}
