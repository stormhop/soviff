package provider

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

type suggestionTestSink struct {
	suggestions []string
}

func (s *suggestionTestSink) RemoteID(string)                      {}
func (s *suggestionTestSink) ItemStarted(model.Item)               {}
func (s *suggestionTestSink) ItemDelta(string, string, string)     {}
func (s *suggestionTestSink) ItemCompleted(model.Item)             {}
func (s *suggestionTestSink) ApprovalRequested(model.Approval)     {}
func (s *suggestionTestSink) ApprovalResolved(string, string)      {}
func (s *suggestionTestSink) UsageUpdated(string, model.Usage)     {}
func (s *suggestionTestSink) Error(string, string, string, string) {}
func (s *suggestionTestSink) PromptSuggestion(text string) {
	s.suggestions = append(s.suggestions, text)
}

func TestNormalizeAndEmitPromptSuggestion(t *testing.T) {
	if got := NormalizePromptSuggestion("  Run the unit tests  "); got != "Run the unit tests" {
		t.Fatalf("got %q", got)
	}
	for _, invalid := range []string{"", "   ", "NO_PREDICTION", `{"a":1}`, `[1,2]`, strings.Repeat("a", 1001)} {
		if got := NormalizePromptSuggestion(invalid); got != "" {
			t.Fatalf("expected empty for %q, got %q", invalid, got)
		}
	}
	sink := &suggestionTestSink{}
	EmitPromptSuggestion(sink, "NO_PREDICTION")
	EmitPromptSuggestion(sink, "  Add tests for delete  ")
	if len(sink.suggestions) != 1 || sink.suggestions[0] != "Add tests for delete" {
		t.Fatalf("unexpected suggestions %+v", sink.suggestions)
	}
}

type sampleRequest struct {
	ID     int64  `json:"id"`
	Method string `json:"method"`
	Params struct {
		RequestID int64 `json:"requestId"`
	} `json:"params"`
}

func sampleSession(t *testing.T, enabled bool) (*codexAppSession, chan sampleRequest, chan string) {
	t.Helper()
	reader, writer := io.Pipe()
	requests := make(chan sampleRequest, 8)
	suggestions := make(chan string, 8)
	go func() {
		scanner := bufio.NewScanner(reader)
		for scanner.Scan() {
			var request sampleRequest
			if json.Unmarshal(scanner.Bytes(), &request) == nil {
				requests <- request
			}
		}
	}()
	s := &codexAppSession{
		sink:           &channelSuggestionSink{suggestions: suggestions},
		cfg:            SessionConfig{PromptSuggestions: func() bool { return enabled }},
		stdin:          writer,
		pending:        map[int64]pendingRPC{},
		approvals:      map[string]pendingApproval{},
		turns:          map[string]string{},
		readerDone:     make(chan struct{}),
		remoteThreadID: "thread",
		activeTurnID:   "local",
		turnDone:       make(chan error, 1),
	}
	t.Cleanup(func() { writer.Close() })
	return s, requests, suggestions
}

type channelSuggestionSink struct {
	suggestionTestSink
	suggestions chan string
}

func (s *channelSuggestionSink) PromptSuggestion(text string) { s.suggestions <- text }

func nextSampleRequest(t *testing.T, requests <-chan sampleRequest, method string) sampleRequest {
	t.Helper()
	select {
	case request := <-requests:
		if request.Method != method {
			t.Fatalf("got %s, want %s", request.Method, method)
		}
		return request
	case <-time.After(3 * time.Second):
		t.Fatalf("no %s request", method)
		return sampleRequest{}
	}
}

func answerSample(t *testing.T, s *codexAppSession, id int64, text string) {
	t.Helper()
	s.mu.Lock()
	pending, ok := s.pending[id]
	s.mu.Unlock()
	if !ok {
		t.Fatalf("request %d is not pending", id)
	}
	result, _ := json.Marshal(map[string]string{"text": text})
	pending.ch <- rpcEnvelope{Result: result}
}

func TestCodexSuggestsTheNextPromptAfterATurn(t *testing.T) {
	s, requests, suggestions := sampleSession(t, true)
	finishTurn(s, "thread", "completed")
	answerSample(t, s, nextSampleRequest(t, requests, "thread/sample").ID, "Run the tests")
	select {
	case got := <-suggestions:
		if got != "Run the tests" {
			t.Fatalf("got %q", got)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no suggestion")
	}
}

func TestCodexDoesNotSampleWhenSuggestionsAreOff(t *testing.T) {
	s, requests, _ := sampleSession(t, false)
	finishTurn(s, "thread", "completed")
	select {
	case request := <-requests:
		t.Fatalf("unexpected request %+v", request)
	case <-time.After(100 * time.Millisecond):
	}
}

func TestCodexCancelsTheSampleWhenANewTurnStarts(t *testing.T) {
	s, requests, suggestions := sampleSession(t, true)
	finishTurn(s, "thread", "completed")
	sample := nextSampleRequest(t, requests, "thread/sample")
	ctx, cancel := context.WithCancel(context.Background())
	turn := make(chan error, 1)
	go func() { turn <- s.SendTurn(ctx, TurnInput{TurnID: "next", Prompt: "Go on"}) }()
	seen := map[string]sampleRequest{}
	for len(seen) < 2 {
		select {
		case request := <-requests:
			seen[request.Method] = request
		case <-time.After(3 * time.Second):
			t.Fatalf("requests: %+v", seen)
		}
	}
	if _, ok := seen["turn/start"]; !ok || seen["thread/sample/cancel"].Params.RequestID != sample.ID {
		t.Fatalf("requests: %+v", seen)
	}
	cancel()
	<-turn
	select {
	case got := <-suggestions:
		t.Fatalf("stale suggestion %q", got)
	default:
	}
}

func TestClaudeHelpTimeoutIsNotRemembered(t *testing.T) {
	previous := claudeHelpTimeout
	t.Cleanup(func() { claudeHelpTimeout = previous })
	binary := testcli.Script(t, filepath.Join(t.TempDir(), "claude"), "#!/bin/sh\necho '--prompt-suggestions'\n")
	claudeHelpTimeout = time.Nanosecond
	if claudeSupportsPromptSuggestions(binary) {
		t.Fatal("the check did not time out")
	}
	claudeHelpTimeout = 30 * time.Second
	if !claudeSupportsPromptSuggestions(binary) {
		t.Fatal("a timed out check was remembered as unsupported")
	}
}

func TestClaudeGetsTheSuggestionFlagOnlyWhenEnabled(t *testing.T) {
	previous := claudeHelpTimeout
	claudeHelpTimeout = 30 * time.Second
	t.Cleanup(func() { claudeHelpTimeout = previous })
	for _, enabled := range []bool{true, false} {
		dir := t.TempDir()
		binary := filepath.Join(dir, "claude")
		script := "#!/bin/sh\nif [ \"$1\" = \"--help\" ]; then echo '--prompt-suggestions'; exit 0; fi\nprintf '%s\\n' \"$@\" > \"" + filepath.ToSlash(dir) + "/args\"\n"
		binary = testcli.Script(t, binary, script)
		s := &claudeSession{cfg: SessionConfig{Binary: binary, Workspace: dir, PromptSuggestions: func() bool { return enabled }}, sink: &suggestionTestSink{}}
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		_ = s.SendTurn(ctx, TurnInput{TurnID: "turn", Prompt: "Hello"})
		cancel()
		args, err := os.ReadFile(filepath.Join(dir, "args"))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(args), "--prompt-suggestions") != enabled {
			t.Fatalf("enabled=%v args=%s", enabled, args)
		}
	}
}
