package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func TestAPIStreamingDeltasAndUsage(t *testing.T) {
	for _, kind := range []string{"openai", "anthropic", "openai-compatible"} {
		t.Run(kind, func(t *testing.T) {
			ws := t.TempDir()
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/event-stream")
				flusher, _ := w.(http.Flusher)
				writeEv := func(ev, data string) {
					if ev != "" {
						fmt.Fprintf(w, "event: %s\n", ev)
					}
					fmt.Fprintf(w, "data: %s\n\n", data)
					if flusher != nil {
						flusher.Flush()
					}
				}
				switch kind {
				case "openai":
					writeEv("response.output_text.delta", `{"type":"response.output_text.delta","delta":"Hello "}`)
					writeEv("response.output_text.delta", `{"type":"response.output_text.delta","delta":"stream"}`)
					writeEv("response.output_item.done", `{"type":"response.output_item.done","item":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Hello stream"}]}}`)
					writeEv("response.completed", `{"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":100,"output_tokens":25,"input_tokens_details":{"cached_tokens":10}}}}`)
				case "anthropic":
					writeEv("message_start", `{"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":10}}}`)
					writeEv("content_block_start", `{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`)
					writeEv("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello "}}`)
					writeEv("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"stream"}}`)
					writeEv("content_block_stop", `{"type":"content_block_stop","index":0}`)
					writeEv("message_delta", `{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":25}}`)
				default:
					writeEv("", `{"choices":[{"delta":{"content":"Hello "}}]}`)
					writeEv("", `{"choices":[{"delta":{"content":"stream"},"finish_reason":"stop"}]}`)
					writeEv("", `{"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":25}}`)
					writeEv("", `[DONE]`)
				}
			}))
			defer srv.Close()

			adapter := NewAPIAdapter(kind)
			sink := newRecordingSink()
			var saved []json.RawMessage
			sess, err := adapter.Open(context.Background(), SessionConfig{
				ThreadID:     "t-api",
				Workspace:    ws,
				ProviderID:   kind,
				ProviderName: kind,
				Kind:         kind,
				Model:        "test-model",
				BaseURL:      srv.URL,
				APIKey:       "secret",
				LoadMessages: func() ([]json.RawMessage, error) { return saved, nil },
				SaveMessages: func(m []json.RawMessage) error { saved = m; return nil },
			}, sink)
			if err != nil {
				t.Fatal(err)
			}
			defer sess.Close()

			if err := sess.SendTurn(context.Background(), TurnInput{
				TurnID:   "turn-1",
				Prompt:   "say hi",
				Settings: model.TurnSettings{Mode: "auto"},
			}); err != nil {
				t.Fatal(err)
			}

			sink.mu.Lock()
			joined := strings.Join(sink.deltas, "")
			usages := append([]model.Usage(nil), sink.usages...)
			sink.mu.Unlock()
			if joined != "Hello stream" {
				t.Fatalf("expected streamed deltas 'Hello stream', got %q", joined)
			}
			if len(usages) == 0 || usages[0].InputTokens != 100 || usages[0].OutputTokens != 25 || usages[0].CostKnown {
				t.Fatalf("unexpected usage: %+v", usages)
			}
		})
	}
}

func TestAPIAskModeApprovalsAndPlanModeBlocksWrites(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "hello.txt"), []byte("v1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	var reqCount atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := reqCount.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if n%2 == 1 {
			args := `{"path":"hello.txt","old_text":"v1","new_text":"v2"}`
			fmt.Fprintf(w, `{"choices":[{"message":{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"edit_file","arguments":%q}}]},"finish_reason":"tool_calls"}]}`, args)
			return
		}
		fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"Done."},"finish_reason":"stop"}]}`)
	}))
	defer srv.Close()

	adapter := NewAPIAdapter("openai-compatible")
	sink := newRecordingSink()
	var saved []json.RawMessage
	sess, err := adapter.Open(context.Background(), SessionConfig{
		ThreadID:     "t-ask",
		Workspace:    ws,
		ProviderID:   "api",
		ProviderName: "API",
		Kind:         "openai-compatible",
		Model:        "test",
		BaseURL:      srv.URL,
		APIKey:       "k",
		LoadMessages: func() ([]json.RawMessage, error) { return saved, nil },
		SaveMessages: func(m []json.RawMessage) error { saved = m; return nil },
	}, sink)
	if err != nil {
		t.Fatal(err)
	}
	defer sess.Close()

	if err := sess.SendTurn(context.Background(), TurnInput{
		TurnID:   "turn-plan",
		Prompt:   "edit in plan mode",
		Settings: model.TurnSettings{Mode: "plan"},
	}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(ws, "hello.txt")); string(b) != "v1\n" {
		t.Fatalf("plan mode modified file: %q", b)
	}

	errCh := make(chan error, 1)
	go func() {
		errCh <- sess.SendTurn(context.Background(), TurnInput{
			TurnID:   "turn-deny",
			Prompt:   "edit with deny",
			Settings: model.TurnSettings{Mode: "ask"},
		})
	}()
	select {
	case app := <-sink.approvalCh:
		if err := sess.RespondApproval(app.ID, Decision{Action: "deny"}); err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("approval not requested in ask mode")
	}
	if err := <-errCh; err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(ws, "hello.txt")); string(b) != "v1\n" {
		t.Fatalf("denied edit modified file: %q", b)
	}

	go func() {
		errCh <- sess.SendTurn(context.Background(), TurnInput{
			TurnID:   "turn-allow",
			Prompt:   "edit with allow",
			Settings: model.TurnSettings{Mode: "ask"},
		})
	}()
	select {
	case app := <-sink.approvalCh:
		if err := sess.RespondApproval(app.ID, Decision{Action: "allow"}); err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("second approval not requested")
	}
	if err := <-errCh; err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(ws, "hello.txt")); string(b) != "v2\n" {
		t.Fatalf("allowed edit did not update file: %q", b)
	}
}
