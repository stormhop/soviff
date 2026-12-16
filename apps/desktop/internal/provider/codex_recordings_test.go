package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
)

func TestRecordedCodexTurns(t *testing.T) {
	for _, name := range []string{"message", "edit", "shell", "denied", "failed-turn", "usage-limit", "interrupt"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			data, err := os.ReadFile(filepath.Join("testdata", "codex", name+".jsonl"))
			if err != nil {
				t.Fatal(err)
			}
			dir := t.TempDir()
			sink := newRecordingSink()
			replies := &approvalBuffer{}
			session := &codexAppSession{
				cfg: SessionConfig{Workspace: dir}, sink: sink, stdin: replies,
				activeTurnID: "local-turn", turnDone: make(chan error, 1),
				itemIDs: map[string]string{}, startedItems: map[string]bool{},
				approvals: map[string]pendingApproval{},
			}
			scanner := bufio.NewScanner(bytes.NewReader(bytes.ReplaceAll(data, []byte("/fixture/repo"), []byte(filepath.ToSlash(dir)))))
			for scanner.Scan() {
				var entry struct {
					Dir string
					Msg rpcEnvelope
				}
				if err := json.Unmarshal(scanner.Bytes(), &entry); err != nil {
					t.Fatal(err)
				}
				if entry.Dir != "out" || entry.Msg.Method == "" {
					continue
				}
				if len(entry.Msg.ID) > 0 {
					session.handleServerRequest(entry.Msg)
					if len(sink.approvals) != 1 {
						t.Fatalf("unexpected approvals: %v", sink.approvals)
					}
					if err := session.RespondApproval(sink.approvals[0].ID, Decision{Action: "deny"}); err != nil {
						t.Fatal(err)
					}
				} else {
					session.handleNotification(entry.Msg)
				}
			}
			if err := scanner.Err(); err != nil {
				t.Fatal(err)
			}
			select {
			case outcome := <-session.turnDone:
				switch name {
				case "interrupt":
					if !errors.Is(outcome, context.Canceled) {
						t.Fatalf("interrupt: %v", outcome)
					}
				case "usage-limit":
					if outcome == nil || len(sink.errors) != 0 || orchestrator.ClassifyError(outcome, time.Now()).Code != "usage_limit" {
						t.Fatalf("usage limit: %v, extra errors %v", outcome, sink.errors)
					}
				case "failed-turn":
					if outcome == nil || len(sink.errors) != 0 || orchestrator.ClassifyError(outcome, time.Now()).Code != "model_unavailable" ||
						strings.Count(outcome.Error(), "soviff-fixture-unavailable") != 1 {
						t.Fatalf("expected a single model refusal, got %v and extra errors %v", outcome, sink.errors)
					}
				default:
					if outcome != nil {
						t.Fatal(outcome)
					}
				}
			default:
				t.Fatal("turn never completed")
			}
			switch name {
			case "message":
				if strings.Join(sink.deltas, "") != "SOVIFF_READY" || len(sink.usages) == 0 || sink.usages[len(sink.usages)-1].ContextWindow <= 0 {
					t.Fatal("missing streamed text or usage")
				}
			case "edit", "shell", "denied":
				found := false
				for _, it := range sink.completed {
					switch {
					case name == "edit" && it.Kind == model.ItemFileChange:
						var change model.FileChangePayload
						if err := json.Unmarshal(it.Payload, &change); err != nil {
							t.Fatal(err)
						}
						for _, f := range change.Changes {
							if f.Path == "sample.txt" && strings.Contains(f.Diff, "+after") {
								found = true
							}
						}
					case name == "shell" && it.Kind == model.ItemCommand:
						var cmd model.CommandPayload
						if err := json.Unmarshal(it.Payload, &cmd); err != nil {
							t.Fatal(err)
						}
						found = cmd.ExitCode != nil && *cmd.ExitCode == 0 && strings.Contains(cmd.Command, "pwd")
					case name == "denied" && it.Kind == model.ItemCommand && it.Status == model.ItemDeclined:
						found = strings.Contains(replies.String(), `"decline"`)
					}
				}
				if !found {
					t.Fatalf("missing expected item for %s", name)
				}
			}
		})
	}
}

func TestRecordedCodexRPCError(t *testing.T) {
	file, err := os.Open(filepath.Join("testdata", "codex", "error.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	input, writer := io.Pipe()
	defer input.Close()
	defer writer.Close()
	output, reply := io.Pipe()
	defer output.Close()
	defer reply.Close()
	session := &codexAppSession{stdin: writer, readerDone: make(chan struct{}), pending: make(map[int64]pendingRPC)}
	go session.readLoop(output)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	complete := make(chan error, 1)
	go func() {
		_, err := session.call(ctx, "turn/interrupt", map[string]string{"threadId": "fixture-1", "turnId": "fixture-2"})
		complete <- err
	}()
	var request rpcEnvelope
	if err := json.NewDecoder(input).Decode(&request); err != nil {
		t.Fatal(err)
	}
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		var entry struct {
			Dir string
			Msg rpcEnvelope
		}
		if err := json.Unmarshal(scanner.Bytes(), &entry); err != nil {
			t.Fatal(err)
		}
		if entry.Dir == "out" && entry.Msg.Error != nil {
			entry.Msg.ID = request.ID
			if err := json.NewEncoder(reply).Encode(entry.Msg); err != nil {
				t.Fatal(err)
			}
			break
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if err := <-complete; err == nil || !strings.Contains(err.Error(), "no active turn to interrupt") {
		t.Fatalf("unexpected RPC error: %v", err)
	}
}
