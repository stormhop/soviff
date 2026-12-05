package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/stormhop/hunklo/apps/desktop/internal/workspaces"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/orchestrator"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
)

type checkpointTestAdapter struct {
	session         *checkpointTestSession
	breakCheckpoint bool
	opens           atomic.Int32
}

func (a *checkpointTestAdapter) ID() string { return "checkpoint-test" }

func (a *checkpointTestAdapter) Capabilities(string) provider.Capabilities {
	return provider.Capabilities{Modes: []string{"auto"}, Rollback: true}
}

func (a *checkpointTestAdapter) Open(_ context.Context, cfg provider.SessionConfig, sink provider.Sink) (provider.Session, error) {
	a.opens.Add(1)
	a.session = &checkpointTestSession{cfg: cfg, sink: sink, breakCheckpoint: a.breakCheckpoint}
	return a.session, nil
}

type checkpointTestSession struct {
	cfg             provider.SessionConfig
	sink            provider.Sink
	turnID          string
	rollbacks       []string
	breakCheckpoint bool
}

type archiveRaceAdapter struct {
	opens        atomic.Int32
	closeStarted chan struct{}
	releaseClose chan struct{}
	closeOnce    sync.Once
	releaseOnce  sync.Once
}

func (a *archiveRaceAdapter) release() {
	a.releaseOnce.Do(func() { close(a.releaseClose) })
}

func (a *archiveRaceAdapter) ID() string { return "archive-race" }

func (a *archiveRaceAdapter) Capabilities(string) provider.Capabilities {
	return provider.Capabilities{Modes: []string{"auto"}}
}

func (a *archiveRaceAdapter) Open(_ context.Context, _ provider.SessionConfig, _ provider.Sink) (provider.Session, error) {
	a.opens.Add(1)
	return &archiveRaceSession{adapter: a}, nil
}

type archiveRaceSession struct {
	adapter *archiveRaceAdapter
}

func (s *archiveRaceSession) SendTurn(context.Context, provider.TurnInput) error { return nil }
func (s *archiveRaceSession) Interrupt() error                                   { return nil }
func (s *archiveRaceSession) RespondApproval(string, provider.Decision) error    { return nil }
func (s *archiveRaceSession) Compact() error                                     { return nil }
func (s *archiveRaceSession) Close() error {
	s.adapter.closeOnce.Do(func() {
		close(s.adapter.closeStarted)
		<-s.adapter.releaseClose
	})
	return nil
}

func (s *checkpointTestSession) SendTurn(_ context.Context, turn provider.TurnInput) error {
	s.turnID = turn.TurnID
	if err := os.WriteFile(filepath.Join(s.cfg.Workspace, "agent-created.bin"), []byte{0, 1, 2, 255}, 0600); err != nil {
		return err
	}
	if s.breakCheckpoint {
		objects := filepath.Join(s.cfg.Workspace, ".git", "objects")
		if err := os.Rename(objects, objects+"-checkpoint-test"); err != nil {
			return err
		}
	}
	s.sink.RemoteID("checkpoint-test-remote")
	return nil
}

func (s *checkpointTestSession) Rollback(_ context.Context, beforeTurnID string) error {
	s.rollbacks = append(s.rollbacks, beforeTurnID)
	return nil
}

func (s *checkpointTestSession) Interrupt() error                                { return nil }
func (s *checkpointTestSession) RespondApproval(string, provider.Decision) error { return nil }
func (s *checkpointTestSession) Compact() error                                  { return nil }
func (s *checkpointTestSession) Close() error                                    { return nil }

func rawMessage(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func waitThread(t *testing.T, h *Harness, id string) ThreadSnapshot {
	t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		snap, err := h.GetThread(id)
		if err != nil {
			t.Fatal(err)
		}
		afterCheckpointSaved := !h.currentAppSettings().Checkpoints.Enabled || len(snap.Turns) == 0 || snap.Turns[len(snap.Turns)-1].CheckpointAfter != ""
		if snap.Thread.Status != model.ThreadRunning && snap.Thread.Status != model.ThreadStarting && afterCheckpointSaved {
			return snap
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("agent did not finish")
	return ThreadSnapshot{}
}

func TestThreadCheckpointsAndRevertLifecycle(t *testing.T) {
	repoPath := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	enableTestCheckpoints(t, h)
	defer h.Close()
	adapter := &checkpointTestAdapter{}
	h.adapters["fake"] = adapter
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: "/bin/sh"}}}); err != nil {
		t.Fatal(err)
	}
	started, err := h.SendThread(ThreadSendRequest{Repo: repoPath, Provider: "fake", Prompt: "make a change"})
	if err != nil {
		t.Fatal(err)
	}
	completed := waitThread(t, h, started.Thread.ID)
	deadline := time.Now().Add(2 * time.Second)
	for len(completed.Checkpoints) < 2 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
		completed, err = h.GetThread(started.Thread.ID)
		if err != nil {
			t.Fatal(err)
		}
	}
	if len(completed.Checkpoints) != 2 || completed.Checkpoints[0].Phase != "before" || completed.Checkpoints[1].Phase != "after" {
		t.Fatalf("expected before and after checkpoints, got %+v", completed.Checkpoints)
	}
	path := filepath.Join(repoPath, "agent-created.bin")
	if data, err := os.ReadFile(path); err != nil || len(data) != 4 || data[3] != 255 {
		t.Fatalf("agent change missing: %v %v", data, err)
	}
	if _, err := h.UndoTurn(started.Thread.ID, completed.Turns[0].ID, completed.Turns[0].ID); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("revert left the binary file: %v", err)
	}
	result, err := h.GetThread(started.Thread.ID)
	if err != nil || len(result.Turns) != 1 || result.Turns[0].Status != "reverted" {
		t.Fatalf("turn state was not marked reverted: %+v %v", result.Turns, err)
	}
	if len(adapter.session.rollbacks) != 1 || adapter.session.rollbacks[0] != result.Turns[0].ID {
		t.Fatalf("provider rollback did not receive the before-turn ID: %+v", adapter.session.rollbacks)
	}
	if _, err := h.UndoTurn(started.Thread.ID, completed.Turns[0].ID, completed.Turns[0].ID); err == nil {
		t.Fatal("already reverted turn accepted")
	}
	if len(adapter.session.rollbacks) != 1 {
		t.Fatalf("repeating revert called provider again: %+v", adapter.session.rollbacks)
	}
}

func TestArchiveSerializesWithSend(t *testing.T) {
	repoPath := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	adapter := &archiveRaceAdapter{closeStarted: make(chan struct{}), releaseClose: make(chan struct{})}
	defer adapter.release()
	h.adapters["fake"] = adapter
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: os.Args[0]}}}); err != nil {
		t.Fatal(err)
	}
	started, err := h.SendThread(ThreadSendRequest{Repo: repoPath, Provider: "fake", Prompt: "Initial turn"})
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, h, started.Thread.ID)

	archiveResult := make(chan error, 1)
	go func() {
		_, archiveErr := h.ArchiveThread(started.Thread.ID)
		archiveResult <- archiveErr
	}()
	select {
	case <-adapter.closeStarted:
	case <-time.After(5 * time.Second):
		t.Fatal("archive did not evict the idle provider session")
	}

	sendResult := make(chan error, 1)
	go func() {
		_, sendErr := h.SendThread(ThreadSendRequest{Repo: repoPath, ID: started.Thread.ID, Provider: "fake", Prompt: "Racing turn"})
		sendResult <- sendErr
	}()
	select {
	case sendErr := <-sendResult:
		if sendErr == nil || !strings.Contains(sendErr.Error(), "archived") {
			t.Fatalf("expected archived-thread send to be rejected before session close completes, got %v", sendErr)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("send did not reject the archived thread while session close was blocked")
	}

	select {
	case err := <-archiveResult:
		t.Fatalf("archive completed before blocked session close was released: %v", err)
	default:
	}
	adapter.release()
	select {
	case err := <-archiveResult:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("archive did not complete")
	}
	if got := adapter.opens.Load(); got != 1 {
		t.Fatalf("racing send opened another provider session: %d", got)
	}
}

func TestCheckpointSaveFailureIsRecordedWithoutRetry(t *testing.T) {
	repoPath := repo(t)
	adapter := &checkpointTestAdapter{breakCheckpoint: true}
	h := NewHarness(&Store{Dir: t.TempDir()})
	enableTestCheckpoints(t, h)
	defer h.Close()
	h.adapters["fake"] = adapter
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: "/bin/sh"}}}); err != nil {
		t.Fatal(err)
	}
	started, err := h.SendThread(ThreadSendRequest{Repo: repoPath, Provider: "fake", Prompt: "make a change"})
	if err != nil {
		t.Fatal(err)
	}
	objects := filepath.Join(repoPath, ".git", "objects")
	backup := objects + "-checkpoint-test"
	defer func() {
		if _, err := os.Stat(backup); err == nil {
			_ = os.Rename(backup, objects)
		}
	}()
	var snapshot ThreadSnapshot
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		snapshot, err = h.GetThread(started.Thread.ID)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, item := range snapshot.Items {
			if item.Kind == model.ItemError {
				var payload model.ErrorPayload
				if json.Unmarshal(item.Payload, &payload) == nil && payload.Code == "checkpoint_failed" {
					found = true
				}
			}
		}
		if found {
			if err := os.Rename(backup, objects); err != nil {
				t.Fatal(err)
			}
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	found := false
	for _, item := range snapshot.Items {
		if item.Kind == model.ItemError {
			var payload model.ErrorPayload
			if json.Unmarshal(item.Payload, &payload) == nil && payload.Code == "checkpoint_failed" {
				found = true
			}
		}
	}
	if !found || len(snapshot.Turns) != 1 || snapshot.Turns[0].CheckpointAfter != "" || snapshot.Thread.Status != model.ThreadCompleted {
		t.Fatalf("checkpoint failure was not persisted correctly: %+v", snapshot)
	}
	if adapter.opens.Load() != 1 {
		t.Fatalf("checkpoint failure retried the provider turn %d times", adapter.opens.Load())
	}
	h.mu.Lock()
	_, active := h.active[started.Thread.ID]
	h.mu.Unlock()
	if active {
		t.Fatal("workspace lock remained active after checkpoint failure")
	}
}

func TestTurnCompletionFailureSkipsCheckpointAndQueuedLaunch(t *testing.T) {
	repoPath := repo(t)
	adapter := &checkpointTestAdapter{}
	h := NewHarness(&Store{Dir: t.TempDir()})
	enableTestCheckpoints(t, h)
	defer h.Close()
	h.adapters["fake"] = adapter
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: "/bin/sh"}}}); err != nil {
		t.Fatal(err)
	}
	h.commitTurnCompleteFn = func(string, string, orchestrator.Decision) (*model.QueuedMessage, error) {
		return &model.QueuedMessage{ID: "queued", Prompt: "must not run"}, errors.New("commit failed")
	}
	started, err := h.SendThread(ThreadSendRequest{Repo: repoPath, Provider: "fake", Prompt: "make a change"})
	if err != nil {
		t.Fatal(err)
	}
	var snapshot ThreadSnapshot
	deadline := time.Now().Add(5 * time.Second)
	found := false
	for time.Now().Before(deadline) {
		snapshot, err = h.GetThread(started.Thread.ID)
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range snapshot.Items {
			if item.Kind == model.ItemError {
				var payload model.ErrorPayload
				if json.Unmarshal(item.Payload, &payload) == nil && payload.Code == "turn_persist_failed" {
					found = true
				}
			}
		}
		if found {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(100 * time.Millisecond)
	snapshot, err = h.GetThread(started.Thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !found || len(snapshot.Turns) != 1 || snapshot.Turns[0].CheckpointAfter != "" {
		t.Fatalf("completion persistence failure wrote an after checkpoint: %+v", snapshot)
	}
	if adapter.opens.Load() != 1 {
		t.Fatalf("completion failure launched a popped queued turn: %d provider opens", adapter.opens.Load())
	}
	h.mu.Lock()
	_, active := h.active[started.Thread.ID]
	h.mu.Unlock()
	if active {
		t.Fatal("workspace lock remained active after completion failure")
	}
}

func TestAPIAgentsEditAndResume(t *testing.T) {
	for _, kind := range []string{"openai", "openai-compatible", "anthropic"} {
		t.Run(kind, func(t *testing.T) {
			d := repo(t)
			var requests atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Messages []json.RawMessage `json:"messages"`
					Input    []json.RawMessage `json:"input"`
					Tools    []json.RawMessage `json:"tools"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
				}
				if len(body.Tools) != 5 {
					t.Errorf("missing tools: %d", len(body.Tools))
				}
				foundGitDiff := false
				for _, tool := range body.Tools {
					if strings.Contains(string(tool), `"git_diff"`) {
						foundGitDiff = true
					}
				}
				if !foundGitDiff {
					t.Error("git_diff tool missing")
				}
				if kind == "openai" {
					body.Messages = body.Input
				}
				if kind == "anthropic" {
					if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != "test-secret" {
						t.Error("invalid Anthropic request")
					}
				} else if kind == "openai" && r.URL.Path != "/v1/responses" {
					t.Error("invalid Responses endpoint")
				} else if kind == "openai-compatible" && r.URL.Path != "/v1/chat/completions" {
					t.Error("invalid Chat Completions endpoint")
				} else if r.Header.Get("Authorization") != "Bearer test-secret" {
					t.Error("invalid OpenAI request")
				}
				n := requests.Add(1)
				if n == 1 {
					args := map[string]string{"path": "hello.go", "old_text": "Value = 1", "new_text": "Value = 42"}
					if kind == "anthropic" {
						_ = json.NewEncoder(w).Encode(map[string]any{"content": []any{map[string]any{"type": "tool_use", "id": "call1", "name": "edit_file", "input": args}}, "stop_reason": "tool_use"})
					} else if kind == "openai" {
						_ = json.NewEncoder(w).Encode(map[string]any{"status": "completed", "output": []any{map[string]any{"type": "reasoning", "id": "reason-1", "summary": []any{}, "encrypted_content": "encrypted-test"}, map[string]any{"type": "function_call", "id": "fc-1", "call_id": "call1", "name": "edit_file", "arguments": string(rawMessage(args))}}})
					} else {
						_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": nil, "tool_calls": []any{map[string]any{"id": "call1", "type": "function", "function": map[string]any{"name": "edit_file", "arguments": string(rawMessage(args))}}}}, "finish_reason": "tool_calls"}}})
					}
					return
				}
				if n == 2 && !strings.Contains(string(body.Messages[len(body.Messages)-1]), "Updated hello.go") {
					t.Error("tool result missing")
				}
				if n == 2 && kind == "openai" && !strings.Contains(string(rawMessage(body.Input)), "encrypted-test") {
					t.Error("reasoning context lost")
				}
				if n == 3 && len(body.Messages) < 5 {
					t.Error("continuation lost conversation")
				}
				if kind == "anthropic" {
					fmt.Fprint(w, `{"content":[{"type":"text","text":"Updated the value."}],"stop_reason":"end_turn"}`)
				} else if kind == "openai" {
					fmt.Fprint(w, `{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Updated the value."}]}]}`)
				} else {
					fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"Updated the value."},"finish_reason":"stop"}]}`)
				}
			}))
			defer server.Close()
			store := &Store{Dir: t.TempDir()}
			h := NewHarness(store)
			p := Provider{ID: kind, Name: kind, Kind: kind, BaseURL: server.URL + "/v1", Model: "test-model"}
			if err := h.Configure(AgentRequest{Providers: []Provider{p}, Keys: map[string]string{kind: "test-secret"}}); err != nil {
				h.Close()
				t.Fatal(err)
			}
			started, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: kind, Prompt: "Change the value"})
			if err != nil {
				h.Close()
				t.Fatal(err)
			}
			done := waitThread(t, h, started.Thread.ID)
			if done.Thread.Status != model.ThreadCompleted {
				h.Close()
				t.Fatalf("%+v", done)
			}
			foundEditPath := false
			for _, it := range done.Items {
				if it.Kind == model.ItemFileChange {
					var fc model.FileChangePayload
					if json.Unmarshal(it.Payload, &fc) == nil {
						for _, ch := range fc.Changes {
							if ch.Path == "hello.go" && ch.Kind == "update" {
								foundEditPath = true
							}
						}
					}
				}
			}
			if !foundEditPath {
				h.Close()
				t.Fatalf("successful API edit path missing from items: %+v", done.Items)
			}
			b, _ := os.ReadFile(filepath.Join(d, "hello.go"))
			if !strings.Contains(string(b), "Value = 42") {
				h.Close()
				t.Fatal(string(b))
			}
			diff, err := ReadDiff(Query{Repo: d, Mode: "working", Path: "hello.go"})
			if err != nil || diff.Added != 1 {
				h.Close()
				t.Fatalf("diff: %+v %v", diff, err)
			}
			h.Close()

			h2 := NewHarness(store)
			defer h2.Close()
			persisted, err := h2.GetThread(started.Thread.ID)
			if err != nil {
				t.Fatal(err)
			}
			foundEditPath = false
			for _, it := range persisted.Items {
				if it.Kind == model.ItemFileChange {
					var fc model.FileChangePayload
					if json.Unmarshal(it.Payload, &fc) == nil {
						for _, ch := range fc.Changes {
							if ch.Path == "hello.go" {
								foundEditPath = true
							}
						}
					}
				}
			}
			if !foundEditPath {
				t.Fatalf("API edit path was not persisted: %+v", persisted.Items)
			}
			providers, _ := h2.Providers()
			for _, restored := range providers {
				if !localAgent(restored) || restored.HasKey {
					t.Fatalf("restored retired provider: %+v", restored)
				}
			}
			if err := h2.Configure(AgentRequest{Providers: []Provider{p}, Keys: map[string]string{kind: "test-secret"}}); err != nil {
				t.Fatal(err)
			}
			p.Model = ""
			if err := h2.Configure(AgentRequest{Providers: []Provider{p}}); err != nil {
				t.Fatal(err)
			}
			if _, err := h2.SendThread(ThreadSendRequest{Repo: d, ID: started.Thread.ID, Prompt: "Explain your change"}); err != nil {
				t.Fatal(err)
			}
			if done = waitThread(t, h2, started.Thread.ID); done.Thread.Status != model.ThreadCompleted {
				t.Fatalf("resume: %+v", done)
			}
			files, _ := os.ReadDir(store.Dir)
			for _, file := range files {
				b, _ := os.ReadFile(filepath.Join(store.Dir, file.Name()))
				if strings.Contains(string(b), "test-secret") {
					t.Fatalf("secret in %s", file.Name())
				}
				if strings.HasSuffix(file.Name(), ".json") || file.Name() == "hunklo.db" {
					info, _ := file.Info()
					if info.Mode().Perm() != 0600 {
						t.Fatalf("%s mode=%v", file.Name(), info.Mode())
					}
				}
			}
		})
	}
}

func TestSessionKeepsProviderAndCanChangeModelPerTurn(t *testing.T) {
	d := repo(t)
	type apiTurn struct {
		Model    string            `json:"model"`
		Messages []json.RawMessage `json:"messages"`
	}
	var turns []apiTurn
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request apiTurn
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			return
		}
		turns = append(turns, request)
		text := fmt.Sprintf("answer %d", len(turns))
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"choices":[{"message":{"role":"assistant","content":%q},"finish_reason":"stop"}]}`, text)
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	providers := []Provider{
		{ID: "first", Name: "First API", Kind: "openai-compatible", BaseURL: server.URL + "/v1", Model: "first-default"},
		{ID: "second", Name: "Second API", Kind: "openai-compatible", BaseURL: server.URL + "/v1", Model: "second-default"},
	}
	if err := h.Configure(AgentRequest{Providers: providers, Keys: map[string]string{"first": "test-key", "second": "test-key"}}); err != nil {
		t.Fatal(err)
	}
	modelOverride := "first-turn-model"
	started, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "first", Model: &modelOverride, Prompt: "first user request"})
	if err != nil {
		t.Fatal(err)
	}
	if result := waitThread(t, h, started.Thread.ID); result.Thread.Status != model.ThreadCompleted {
		t.Fatal(result.Thread.Status)
	}
	continued, err := h.SendThread(ThreadSendRequest{Repo: d, ID: started.Thread.ID, Provider: "first", Prompt: "same route continuation"})
	if err != nil {
		t.Fatal(err)
	}
	if result := waitThread(t, h, continued.Thread.ID); result.Thread.Status != model.ThreadCompleted {
		t.Fatal(result.Thread.Status)
	}
	if turns[0].Model != modelOverride || turns[1].Model != modelOverride || len(turns[1].Messages) < 4 {
		t.Fatalf("same route did not keep model and native context: %+v", turns[:2])
	}
	for _, request := range []ThreadSendRequest{
		{Repo: d, ID: started.Thread.ID, Provider: "second", Prompt: "new provider request"},
		{Repo: d, ID: started.Thread.ID, Prompt: "/handoff second switch in place"},
	} {
		if _, err := h.SendThread(request); err == nil || !strings.Contains(err.Error(), "Hand off to agent") {
			t.Fatalf("expected provider switch to be rejected, got %v", err)
		}
	}
	updatedModel := "another-first-model"
	sent, err := h.SendThread(ThreadSendRequest{Repo: d, ID: started.Thread.ID, Model: &updatedModel, Prompt: "new model request"})
	if err != nil {
		t.Fatal(err)
	}
	result := waitThread(t, h, sent.Thread.ID)
	if result.Thread.Status != model.ThreadCompleted || result.Thread.Provider != "first" || result.Thread.Model != updatedModel {
		t.Fatalf("expected the original provider and the new model: %+v", result.Thread)
	}
	if len(turns) != 3 || turns[2].Model != updatedModel || len(turns[2].Messages) < 6 {
		t.Fatalf("same-provider model change did not keep native context: %+v", turns)
	}
}

func TestAgentToolsBoundaries(t *testing.T) {
	d := repo(t)
	outside := t.TempDir()
	write(t, outside, "private.txt", "secret")
	if err := os.Symlink(outside, filepath.Join(d, "linked")); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"../private.txt", "/etc/passwd", ".git/config", "a/../.git/config", "linked/private.txt"} {
		if _, err := agentTool(d, "read_file", rawMessage(map[string]string{"path": path})); err == nil {
			t.Fatalf("read allowed: %s", path)
		}
		if _, err := agentTool(d, "write_file", rawMessage(map[string]string{"path": path, "content": "changed"})); err == nil {
			t.Fatalf("write allowed: %s", path)
		}
	}
	if _, err := agentTool(d, "write_file", rawMessage(map[string]string{"path": "hello.go", "content": "overwrite"})); err == nil {
		t.Fatal("overwrote existing file")
	}
	if _, err := agentTool(d, "edit_file", rawMessage(map[string]string{"path": "hello.go", "old_text": "missing", "new_text": "overwrite"})); err == nil {
		t.Fatal("accepted stale edit")
	}
	if _, err := agentTool(d, "write_file", rawMessage(map[string]string{"path": "new/created.txt", "content": "created"})); err != nil {
		t.Fatal(err)
	}
	result, err := agentTool(d, "list_files", rawMessage(map[string]string{"path": "new/"}))
	if err != nil || !strings.Contains(result, "created.txt") {
		t.Fatalf("%s %v", result, err)
	}
	if _, err := agentTool(d, "run_command", rawMessage(map[string]string{"path": "hello.go"})); err == nil {
		t.Fatal("unknown tool accepted")
	}
	for _, path := range []string{"../private.txt", ".git/config", "linked/private.txt"} {
		if _, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "working", "path": path})); err == nil {
			t.Fatalf("Git diff allowed: %s", path)
		}
	}
}

func TestAgentGitDiffComparisons(t *testing.T) {
	d := repo(t)
	base := run(t, d, "rev-parse", "HEAD")
	write(t, d, "hello.go", "package hello\n\nvar Value = 2\n")
	run(t, d, "add", "hello.go")
	write(t, d, "hello.go", "package hello\n\nvar Value = 3\n")
	write(t, d, "untracked.txt", "new\n")
	staged, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "staged"}))
	if err != nil || !strings.Contains(staged, "hello.go") || strings.Contains(staged, "untracked.txt") {
		t.Fatalf("staged paths: %s %v", staged, err)
	}
	unstaged, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "unstaged"}))
	if err != nil || !strings.Contains(unstaged, "hello.go") || !strings.Contains(unstaged, "untracked.txt") {
		t.Fatalf("unstaged paths: %s %v", unstaged, err)
	}
	fileDiff, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "unstaged", "path": "hello.go"}))
	if err != nil || !strings.Contains(fileDiff, "+var Value = 3") || !strings.Contains(fileDiff, "-var Value = 2") {
		t.Fatalf("unstaged diff: %s %v", fileDiff, err)
	}
	run(t, d, "commit", "-m", "Second")
	head := run(t, d, "rev-parse", "HEAD")
	historyDiff, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "commit", "base": base, "head": head, "path": "hello.go"}))
	if err != nil || !strings.Contains(historyDiff, "+var Value = 2") || !strings.Contains(historyDiff, "-var Value = 1") {
		t.Fatalf("historical diff: %s %v", historyDiff, err)
	}
	write(t, d, "empty.txt", "")
	emptyDiff, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "working", "path": "empty.txt"}))
	if err != nil || !strings.Contains(emptyDiff, "file is empty") {
		t.Fatalf("empty diff: %s %v", emptyDiff, err)
	}
	write(t, d, "binary.bin", "\x00\x01")
	binaryDiff, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "working", "path": "binary.bin"}))
	if err != nil || !strings.Contains(binaryDiff, "Binary file") {
		t.Fatalf("binary diff: %s %v", binaryDiff, err)
	}
}

func TestAgentCancellationAndExclusion(t *testing.T) {
	d := repo(t)
	entered := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	p := Provider{ID: "api", Name: "API", Kind: "openai", BaseURL: server.URL, Model: "test"}
	if err := h.Configure(AgentRequest{Providers: []Provider{p}, Keys: map[string]string{"api": "key"}}); err != nil {
		t.Fatal(err)
	}
	s, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "api", Prompt: "work"})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("API did not start")
	}
	if _, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "api", Prompt: "second"}); err == nil {
		t.Fatal("concurrent writer allowed")
	}
	if err := h.InterruptThread(s.Thread.ID); err != nil {
		t.Fatal(err)
	}
	if s = waitThread(t, h, s.Thread.ID); s.Thread.Status != model.ThreadStopped {
		t.Fatalf("%+v", s)
	}
}

func TestCLIStreamAndResume(t *testing.T) {
	for _, kind := range []string{"codex", "claude"} {
		t.Run(kind, func(t *testing.T) {
			d := repo(t)
			bin := filepath.Join(t.TempDir(), "agent")
			script := "#!/bin/sh\nif [ \"$1\" = \"app-server\" ]; then exit 2; fi\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"thread.started\",\"thread_id\":\"remote-test\"}' '{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"Done\"}}'\nprintf '%s\\n' \"$@\" > arguments.txt\n"
			if kind == "claude" {
				script = `#!/bin/sh
printf '%s\n' "$@" > arguments.txt
printf '%s\n' "$$" >> launches.txt
while IFS= read -r frame; do
  printf '%s\n' '{"type":"system","subtype":"init","session_id":"remote-test"}' '{"type":"assistant","message":{"content":[{"type":"text","text":"Done"}]}}' '{"type":"result","result":"Done","is_error":false}'
done
`
			}
			if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			h := NewHarness(&Store{Dir: t.TempDir()})
			trustTestProject(t, h, d)
			defer h.Close()
			if err := h.Configure(AgentRequest{Providers: []Provider{{ID: kind, Name: kind, Kind: kind, Binary: bin}}}); err != nil {
				t.Fatal(err)
			}
			request := ThreadSendRequest{Repo: d, Provider: kind, Prompt: "task"}
			if kind == "codex" {
				request.Settings.Mode = "plan"
			}
			s, err := h.SendThread(request)
			if err != nil {
				t.Fatal(err)
			}
			s = waitThread(t, h, s.Thread.ID)
			if s.Thread.Status != model.ThreadCompleted || s.Thread.RemoteID != "remote-test" {
				t.Fatalf("%+v", s.Thread)
			}
			answers := 0
			for _, it := range s.Items {
				if it.Kind == model.ItemAssistantMessage {
					var payload model.MessagePayload
					if json.Unmarshal(it.Payload, &payload) == nil && payload.Text == "Done" {
						answers++
					}
				}
			}
			if answers != 1 {
				t.Fatalf("expected one assistant answer, got %d", answers)
			}
			followup := ThreadSendRequest{Repo: d, ID: s.Thread.ID, Prompt: "follow up"}
			if kind == "codex" {
				followup.Settings.Mode = "plan"
			}
			if _, err := h.SendThread(followup); err != nil {
				t.Fatal(err)
			}
			if s = waitThread(t, h, s.Thread.ID); s.Thread.Status != model.ThreadCompleted {
				t.Fatalf("%+v", s)
			}
			args, _ := os.ReadFile(filepath.Join(d, "arguments.txt"))
			if kind == "codex" && !strings.Contains(string(args), "remote-test") {
				t.Fatal(string(args))
			}
			if kind == "codex" && !strings.Contains(string(args), `sandbox_mode="read-only"`) {
				t.Fatal(string(args))
			}
			if kind == "claude" {
				launches, err := os.ReadFile(filepath.Join(d, "launches.txt"))
				if err != nil || len(strings.Fields(string(launches))) != 1 {
					t.Fatalf("expected one process for both turns: %q, %v", launches, err)
				}
				h.pool.Evict(s.Thread.ID)
				if _, err := h.SendThread(ThreadSendRequest{Repo: d, ID: s.Thread.ID, Prompt: "resume"}); err != nil {
					t.Fatal(err)
				}
				if s = waitThread(t, h, s.Thread.ID); s.Thread.Status != model.ThreadCompleted {
					t.Fatalf("%+v", s)
				}
				args, err = os.ReadFile(filepath.Join(d, "arguments.txt"))
				if err != nil || !strings.Contains(string(args), "--resume\nremote-test\n") {
					t.Fatalf("resume args %q: %v", args, err)
				}
			}
		})
	}
}

func TestIsolatedTaskWorktreeAndResume(t *testing.T) {
	source := repo(t)
	sourceRoot, err := Root(source)
	if err != nil {
		t.Fatal(err)
	}
	base := run(t, source, "rev-parse", "HEAD")
	bin := filepath.Join(t.TempDir(), "codex")
	script := "#!/bin/sh\nif [ \"$1\" = \"app-server\" ]; then exit 2; fi\nprintf '%s\\n' \"$PWD\" >> working-directories.txt\nprintf '%s\\n' '{\"type\":\"thread.started\",\"thread_id\":\"worktree-session\"}' '{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"Done\"}}'\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	store := &Store{Dir: t.TempDir()}
	h := NewHarness(store)
	trustTestProject(t, h, source)
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		h.Close()
		t.Fatal(err)
	}
	started, err := h.SendThread(ThreadSendRequest{Repo: source, Provider: "codex", Prompt: "first", Isolated: true, Settings: TurnSettings{Mode: "full"}})
	if err != nil {
		h.Close()
		t.Fatal(err)
	}
	if started.Thread.Repo != sourceRoot || started.Thread.Worktree == "" || started.Thread.Branch == "" || started.Thread.BaseCommit != base || started.Thread.TargetBranch != "main" {
		h.Close()
		t.Fatalf("incomplete isolated thread metadata: %+v", started.Thread)
	}
	if done := waitThread(t, h, started.Thread.ID); done.Thread.Status != model.ThreadCompleted {
		h.Close()
		t.Fatalf("first turn: %+v", done)
	}
	if _, err := os.Stat(filepath.Join(source, "working-directories.txt")); !os.IsNotExist(err) {
		h.Close()
		t.Fatal("CLI wrote into the source repository")
	}
	workdirs, err := os.ReadFile(filepath.Join(started.Thread.Worktree, "working-directories.txt"))
	if err != nil || !strings.Contains(string(workdirs), started.Thread.Worktree) {
		h.Close()
		t.Fatalf("CLI did not run in task worktree: %q %v", workdirs, err)
	}
	h.Close()

	h = NewHarness(store)
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	resumed, err := h.SendThread(ThreadSendRequest{Repo: source, ID: started.Thread.ID, Prompt: "second", Settings: TurnSettings{Mode: "full"}})
	if err != nil {
		t.Fatal(err)
	}
	if resumed.Thread.Worktree != started.Thread.Worktree || resumed.Thread.Branch != started.Thread.Branch || resumed.Thread.BaseCommit != base {
		t.Fatalf("resume changed the task worktree: %+v", resumed.Thread)
	}
	if done := waitThread(t, h, resumed.Thread.ID); done.Thread.Status != model.ThreadCompleted {
		t.Fatalf("second turn: %+v", done)
	}
	workdirs, err = os.ReadFile(filepath.Join(started.Thread.Worktree, "working-directories.txt"))
	if err != nil || strings.Count(string(workdirs), started.Thread.Worktree) != 2 {
		t.Fatalf("resume did not reuse task worktree: %q %v", workdirs, err)
	}
}

func TestIsolatedTaskRejectsUnavailableWorktree(t *testing.T) {
	source := repo(t)
	store := &Store{Dir: t.TempDir()}
	h := NewHarness(store)
	defer h.Close()
	_, _, err := h.db.CreateThread(model.Thread{
		ID:         "missing-worktree",
		Repo:       source,
		Worktree:   filepath.Join(t.TempDir(), "removed"),
		Branch:     "hunklo/task-missing",
		BaseCommit: run(t, source, "rev-parse", "HEAD"),
		Provider:   "codex",
		Status:     model.ThreadStopped,
	})
	if err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\ntouch source-was-modified\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.SendThread(ThreadSendRequest{Repo: source, ID: "missing-worktree", Prompt: "continue"}); err == nil {
		t.Fatal("resumed thread without its worktree")
	}
	if _, err := os.Stat(filepath.Join(source, "source-was-modified")); !os.IsNotExist(err) {
		t.Fatal("missing worktree fell back to the source repository")
	}
}

func TestIsolatedTaskUsesRepositoryWithCustomRemoteName(t *testing.T) {
	source := repo(t)
	run(t, source, "branch", "-m", "release/stable")
	run(t, source, "remote", "add", "team-origin", "https://git.example.invalid/team/project.git")
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nif [ \"$1\" = \"app-server\" ]; then exit 2; fi\nprintf '%s\\n' '{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"Done\"}}'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	trustTestProject(t, h, source)
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	th, err := h.SendThread(ThreadSendRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true, Settings: TurnSettings{Mode: "plan"}})
	if err != nil {
		t.Fatal(err)
	}
	if done := waitThread(t, h, th.Thread.ID); done.Thread.Status != model.ThreadCompleted {
		t.Fatalf("task with custom remote failed: %+v", done)
	}
	if th.Thread.Worktree == "" || th.Thread.Repo == "" {
		t.Fatalf("unexpected task worktree: %+v", th.Thread)
	}
	if remotes := run(t, source, "remote"); remotes != "team-origin" {
		t.Fatalf("remote configuration changed: %q", remotes)
	}
}

func TestIsolatedTaskRejectsStoreSymlinkIntoSourceRepository(t *testing.T) {
	source := repo(t)
	storeDir := t.TempDir()
	if err := os.Symlink(source, filepath.Join(storeDir, "worktrees")); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: storeDir})
	trustTestProject(t, h, source)
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.SendThread(ThreadSendRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true}); err == nil {
		t.Fatal("accepted a worktree directory symlink into the source repository")
	}
	entries, err := os.ReadDir(source)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.Name() != "hello.go" && entry.Name() != ".git" {
			t.Fatalf("created unexpected source-repository entry %q", entry.Name())
		}
	}
}

func TestIsolatedTaskPreservesPostCheckoutHookChanges(t *testing.T) {
	source := repo(t)
	hookPath := filepath.Join(source, ".git", "hooks", "post-checkout")
	if err := os.WriteFile(hookPath, []byte("#!/bin/sh\nprintf '%s\\n' 'hook change' > hook.txt\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	trustTestProject(t, h, source)
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	_, err := h.SendThread(ThreadSendRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true})
	if err == nil || !strings.Contains(err.Error(), "Create task worktree") {
		t.Fatalf("expected post-checkout hook changes to be preserved: %v", err)
	}
	parts := strings.SplitN(err.Error(), "; task files remain at ", 2)
	if len(parts) != 2 {
		t.Fatalf("unexpected task creation error: %v", err)
	}
	path := strings.SplitN(parts[1], ": worktree contains changes", 2)[0]
	content, readErr := os.ReadFile(filepath.Join(path, "hook.txt"))
	if readErr != nil || strings.TrimSpace(string(content)) != "hook change" {
		t.Fatalf("hook edits were not preserved at %s: %q %v", path, content, readErr)
	}
	run(t, source, "worktree", "remove", "--force", path)
}

func TestIsolatedTaskPreservesCommitFromFailedPostCheckoutHook(t *testing.T) {
	source := repo(t)
	base := run(t, source, "rev-parse", "HEAD")
	hookPath := filepath.Join(source, ".git", "hooks", "post-checkout")
	if err := os.WriteFile(hookPath, []byte("#!/bin/sh\nprintf '%s\\n' 'hook change' > hook.txt\ngit add hook.txt\ngit commit -m 'hook commit'\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	trustTestProject(t, h, source)
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	_, err := h.SendThread(ThreadSendRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true})
	if err == nil || !strings.Contains(err.Error(), "worktree contains a commit created during checkout") {
		t.Fatalf("expected hook commit to be preserved: %v", err)
	}
	parts := strings.SplitN(err.Error(), "; task files remain at ", 2)
	if len(parts) != 2 {
		t.Fatalf("unexpected task creation error: %v", err)
	}
	path := strings.SplitN(parts[1], ": worktree contains a commit created during checkout", 2)[0]
	head := run(t, path, "rev-parse", "HEAD")
	if head == base || run(t, path, "log", "-1", "--format=%s") != "hook commit" {
		t.Fatalf("hook-created commit was lost: %s", head)
	}
	if sourceHead := run(t, source, "rev-parse", "HEAD"); sourceHead != base {
		t.Fatalf("source branch moved: %s", sourceHead)
	}
	run(t, source, "worktree", "remove", "--force", path)
}

func TestSlowWorktreePreparationDoesNotBlockHarnessAndCloseWaits(t *testing.T) {
	source := repo(t)
	storeDir := t.TempDir()
	marker := filepath.Join(storeDir, "hook-started")
	hookPath := filepath.Join(source, ".git", "hooks", "post-checkout")
	hook := "#!/bin/sh\nprintf started > " + strconv.Quote(marker) + "\nsleep 10\n"
	if err := os.WriteFile(hookPath, []byte(hook), 0700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: storeDir})
	trustTestProject(t, h, source)
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		h.Close()
		t.Fatal(err)
	}
	if _, _, err := h.db.CreateThread(model.Thread{ID: "active-session", Repo: source, Status: model.ThreadRunning}); err != nil {
		h.Close()
		t.Fatal(err)
	}
	cancelled := make(chan struct{})
	var cancelOnce sync.Once
	h.mu.Lock()
	h.active["active-session"] = func() { cancelOnce.Do(func() { close(cancelled) }) }
	h.activeWorkspaces["active-session"] = source
	h.mu.Unlock()
	startResult := make(chan error, 1)
	go func() {
		_, err := h.SendThread(ThreadSendRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true})
		startResult <- err
	}()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(marker); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := os.Stat(marker); err != nil {
		h.Close()
		t.Fatal("post-checkout hook did not start")
	}
	if err := h.InterruptThread("active-session"); err != nil {
		h.Close()
		t.Fatalf("interrupt blocked during worktree preparation: %v", err)
	}
	select {
	case <-cancelled:
	case <-time.After(time.Second):
		h.Close()
		t.Fatal("active thread was not interrupted promptly")
	}
	if _, err := h.GetThread("active-session"); err != nil {
		h.Close()
		t.Fatalf("thread read blocked during worktree preparation: %v", err)
	}
	closeDone := make(chan struct{})
	closeStart := time.Now()
	go func() {
		h.Close()
		close(closeDone)
	}()
	select {
	case <-closeDone:
		if time.Since(closeStart) > 3*time.Second {
			t.Fatal("Close did not cancel the checkout hook promptly")
		}
	case <-time.After(4 * time.Second):
		t.Fatal("Close did not wait for isolated worktree preparation")
	}
	select {
	case err := <-startResult:
		if err == nil {
			t.Fatal("SendThread succeeded after Close")
		}
	case <-time.After(time.Second):
		t.Fatal("SendThread did not return after Close")
	}
	worktrees := run(t, source, "worktree", "list", "--porcelain")
	if strings.Count(worktrees, "worktree ") != 1 {
		t.Fatalf("Close left an unowned task worktree: %s", worktrees)
	}
}

func TestCLIFileActivityPathsAreCanonicalAndPersisted(t *testing.T) {
	d := repo(t)
	store := &Store{Dir: t.TempDir()}
	h := NewHarness(store)
	trustTestProject(t, h, d)
	outside := filepath.Join(t.TempDir(), "outside.txt")
	codexEvent := string(rawMessage(map[string]any{
		"type": "item.completed",
		"item": map[string]any{
			"type": "file_change",
			"changes": []any{
				map[string]string{"kind": "update", "path": filepath.Join(d, "hello.go")},
				map[string]string{"kind": "delete", "path": "deleted.txt"},
				map[string]string{"kind": "add", "path": outside},
				map[string]string{"kind": "add", "path": ".git/config"},
			},
		},
	}))
	bin := filepath.Join(t.TempDir(), "codex")
	script := "#!/bin/sh\nif [ \"$1\" = \"app-server\" ]; then exit 2; fi\ncat >/dev/null\nprintf '%s\\n' '" + codexEvent + "'\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		h.Close()
		t.Fatal(err)
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		h.Close()
		t.Fatal(err)
	}
	started, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "codex", Prompt: "check paths", Settings: TurnSettings{Mode: "full"}})
	if err != nil {
		h.Close()
		t.Fatal(err)
	}
	if done := waitThread(t, h, started.Thread.ID); done.Thread.Status != model.ThreadCompleted {
		h.Close()
		t.Fatalf("%+v", done)
	}
	h.Close()

	loadedHarness := NewHarness(store)
	defer loadedHarness.Close()
	loaded, err := loadedHarness.GetThread(started.Thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	paths := map[string]int{}
	for _, it := range loaded.Items {
		raw := string(it.Payload)
		if strings.Contains(raw, outside) || strings.Contains(raw, ".git/config") {
			t.Fatalf("outside or metadata path was stored: %+v", it)
		}
		if it.Kind == model.ItemFileChange {
			var fc model.FileChangePayload
			if json.Unmarshal(it.Payload, &fc) == nil {
				for _, ch := range fc.Changes {
					if ch.Path != "" {
						paths[ch.Path]++
					}
				}
			}
		}
	}
	if paths["hello.go"] != 1 || paths["deleted.txt"] != 1 || len(paths) != 2 {
		t.Fatalf("unexpected canonical paths: %+v, items: %+v", paths, loaded.Items)
	}
}

func TestCLICancelKillsProcessGroup(t *testing.T) {
	d := repo(t)
	bin := filepath.Join(t.TempDir(), "agent")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nif [ \"$1\" = \"app-server\" ]; then exit 2; fi\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"thread.started\",\"thread_id\":\"waiting\"}'\nsleep 20\nprintf escaped > escaped.txt\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	trustTestProject(t, h, d)
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "cli", Name: "CLI", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	s, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "cli", Prompt: "wait", Settings: TurnSettings{Mode: "plan"}})
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		s, _ = h.GetThread(s.Thread.ID)
		if s.Thread.RemoteID != "" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if s.Thread.RemoteID == "" {
		t.Fatal("CLI never started")
	}
	if err := h.InterruptThread(s.Thread.ID); err != nil {
		t.Fatal(err)
	}
	if s = waitThread(t, h, s.Thread.ID); s.Thread.Status != model.ThreadStopped {
		t.Fatalf("%+v", s)
	}
	if _, err := os.Stat(filepath.Join(d, "escaped.txt")); !os.IsNotExist(err) {
		t.Fatal("process survived cancellation")
	}
}

func TestAgentAPIOriginAndErrors(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	for _, endpoint := range []string{"agent/providers", "agent/configure", "agent/check-provider", "agent/models", "threads/list", "thread/get", "thread/send", "thread/interrupt", "thread/compact"} {
		req := httptest.NewRequest("POST", "http://localhost/api/"+endpoint, strings.NewReader(`{}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "http://untrusted.example")
		w := httptest.NewRecorder()
		a.ServeHTTP(w, req)
		if w.Code != 403 {
			t.Fatalf("%s: %d", endpoint, w.Code)
		}
	}
	d := repo(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(401)
		fmt.Fprint(w, `{"error":{"message":"bad secret-key"}}`)
	}))
	defer server.Close()
	if err := h.Configure(AgentRequest{
		Providers: []Provider{{ID: "errtest", Name: "Test", Kind: "openai", BaseURL: server.URL, Model: "m"}},
		Keys:      map[string]string{"errtest": "secret-key"},
	}); err != nil {
		t.Fatal(err)
	}
	s, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "errtest", Prompt: "fail"})
	if err != nil {
		t.Fatal(err)
	}
	done := waitThread(t, h, s.Thread.ID)
	if done.Thread.Status != model.ThreadFailed {
		t.Fatalf("expected failed thread: %+v", done)
	}
	for _, it := range done.Items {
		if strings.Contains(string(it.Payload), "secret-key") {
			t.Fatalf("secret leaked in item: %s", string(it.Payload))
		}
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "bad", Name: "Bad", Kind: "openai", BaseURL: "http://external.example"}}}); err == nil {
		t.Fatal("insecure external endpoint accepted")
	}
}

func TestAgentModelsReturnsStructuredProviderFailure(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	body := `{"agent":{"providers":[{"id":"fixture","name":"Fixture","kind":"openai","baseURL":"https://api.example.test/v1","model":"model-a"}]}}`
	req := httptest.NewRequest("POST", "http://localhost/api/agent/models", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	a.ServeHTTP(recorder, req)
	var result ProviderCheck
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if recorder.Code == http.StatusOK || !strings.Contains(recorder.Body.String(), "Choose an installed coding agent") {
		t.Fatalf("status %d result %+v", recorder.Code, result)
	}
}

func TestAgentCheckProviderReturnsStructuredFailure(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	body := `{"agent":{"providers":[{"id":"fixture","name":"Fixture","kind":"openai","baseURL":"https://api.example.test/v1","model":"model-a"}]}}`
	req := httptest.NewRequest("POST", "http://localhost/api/agent/check-provider", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	a.ServeHTTP(recorder, req)
	var result ProviderCheck
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if recorder.Code == http.StatusOK || !strings.Contains(recorder.Body.String(), "Choose an installed coding agent") {
		t.Fatalf("status %d result %+v", recorder.Code, result)
	}
}

func TestAgentRecoveryAndReportedFailure(t *testing.T) {
	d := repo(t)
	store := &Store{Dir: t.TempDir()}
	h0 := NewHarness(store)
	if _, _, err := h0.db.CreateThread(model.Thread{
		ID:       "interrupted",
		Repo:     d,
		Provider: "codex",
		Status:   model.ThreadRunning,
		RemoteID: "provider-session",
	}); err != nil {
		h0.Close()
		t.Fatal(err)
	}
	h0.Close()

	h := NewHarness(store)
	trustTestProject(t, h, d)
	s, err := h.GetThread("interrupted")
	if err != nil || s.Thread.Status != model.ThreadStopped || s.Thread.RemoteID != "provider-session" {
		h.Close()
		t.Fatalf("%+v %v", s, err)
	}
	bin := filepath.Join(t.TempDir(), "agent")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nIFS= read -r frame\nprintf '%s\\n' '{\"type\":\"result\",\"is_error\":true,\"result\":\"Authentication failed\"}'\n"), 0700); err != nil {
		h.Close()
		t.Fatal(err)
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "claude", Name: "Claude", Kind: "claude", Binary: bin}}}); err != nil {
		h.Close()
		t.Fatal(err)
	}
	s, err = h.SendThread(ThreadSendRequest{Repo: d, Provider: "claude", Prompt: "task"})
	if err != nil {
		h.Close()
		t.Fatal(err)
	}
	if s = waitThread(t, h, s.Thread.ID); s.Thread.Status != model.ThreadFailed {
		h.Close()
		t.Fatalf("%+v", s)
	}
	h.Close()
	if _, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "claude", Prompt: "task"}); err == nil {
		t.Fatal("harness accepted a task after shutdown")
	}
}

func TestCLIModeSandboxAndPermissions(t *testing.T) {
	cases := []struct {
		kind string
		mode string
		want string
	}{
		{"codex", "plan", `sandbox_mode="read-only"`},
		{"codex", "full", `sandbox_mode="danger-full-access"`},
		{"claude", "plan", "plan"},
		{"claude", "auto", "auto"},
		{"claude", "ask", "--permission-mode\ndefault"},
		{"claude", "own", "--input-format"},
		{"claude", "accept-edits", "acceptEdits"},
		{"claude", "full-access", "--dangerously-skip-permissions"},
	}
	for _, tc := range cases {
		t.Run(tc.kind+"_"+tc.mode, func(t *testing.T) {
			d := repo(t)
			bin := filepath.Join(t.TempDir(), "agent")
			script := "#!/bin/sh\nif [ \"$1\" = \"app-server\" ]; then exit 2; fi\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"ok\"}}'\nprintf '%s\\n' \"$@\" > arguments.txt\n"
			if tc.kind == "claude" {
				script = `#!/bin/sh
printf '%s\n' "$@" > arguments.txt
IFS= read -r frame
printf '%s\n' '{"type":"result","result":"ok","is_error":false}'
`
			}
			if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			h := NewHarness(&Store{Dir: t.TempDir()})
			trustTestProject(t, h, d)
			defer h.Close()
			if err := h.Configure(AgentRequest{Providers: []Provider{{ID: tc.kind, Name: tc.kind, Kind: tc.kind, Binary: bin}}}); err != nil {
				t.Fatal(err)
			}
			s, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: tc.kind, Settings: TurnSettings{Mode: tc.mode}, Prompt: "task"})
			if err != nil {
				t.Fatal(err)
			}
			if s = waitThread(t, h, s.Thread.ID); s.Thread.Status != model.ThreadCompleted {
				t.Fatalf("%+v", s)
			}
			args, err := os.ReadFile(filepath.Join(d, "arguments.txt"))
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(string(args), tc.want) {
				t.Fatalf("expected %q in CLI args, got:\n%s", tc.want, string(args))
			}
			if tc.mode == "own" && (strings.Contains(string(args), "--permission-mode") || strings.Contains(string(args), "--dangerously-skip-permissions")) {
				t.Fatal(string(args))
			}
			if tc.kind == "claude" && tc.mode == "full-access" && !strings.Contains(string(args), "Bash") {
				t.Fatalf("expected Bash tool in claude full mode, got:\n%s", string(args))
			}
			if tc.kind == "claude" && (!strings.Contains(string(args), "--permission-prompt-tool") || !strings.Contains(string(args), "mcp__hunklo_permission__approve") || !strings.Contains(string(args), "--mcp-config")) {
				t.Fatalf("expected configured Claude permission prompt MCP tool, got:\n%s", string(args))
			}
		})
	}
}

func TestRevertWithoutProviderRollbackPreservesFiles(t *testing.T) {
	d := repo(t)
	state := &Store{Dir: t.TempDir()}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := os.WriteFile(filepath.Join(d, "agent-created.bin"), []byte{0, 1, 2, 255}, 0600); err != nil {
			t.Error(err)
		}
		fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"Done"},"finish_reason":"stop"}]}`)
	}))
	defer server.Close()
	h := NewHarness(state)
	enableTestCheckpoints(t, h)
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "test", Name: "Test", Kind: "openai-compatible", Model: "fixture", BaseURL: server.URL + "/v1"}}}); err != nil {
		h.Close()
		t.Fatal(err)
	}
	start, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "test", Prompt: "Create binary"})
	if err != nil {
		h.Close()
		t.Fatal(err)
	}
	waitThread(t, h, start.Thread.ID)
	h.Close()
	h = NewHarness(state)
	defer h.Close()
	snap, err := h.GetThread(start.Thread.ID)
	if err != nil || len(snap.Checkpoints) != 2 {
		t.Fatalf("missing checkpoints: %+v %v", snap.Checkpoints, err)
	}
	status := run(t, d, "status", "--porcelain=v2", "-z")
	index := run(t, d, "ls-files", "--stage")
	if _, err = h.UndoTurn(start.Thread.ID, snap.Turns[0].ID, snap.Turns[0].ID); !errors.Is(err, provider.ErrUnsupported) {
		t.Fatalf("expected unsupported: %v", err)
	}
	data, err := os.ReadFile(filepath.Join(d, "agent-created.bin"))
	if err != nil || !bytes.Equal(data, []byte{0, 1, 2, 255}) || run(t, d, "ls-files", "--stage") != index || run(t, d, "status", "--porcelain=v2", "-z") != status {
		t.Fatal("blocked revert modified repository", err)
	}
}

func enableTestCheckpoints(t *testing.T, h *Harness) {
	t.Helper()
	if _, err := (&API{Harness: h}).SetSettings(rawMessage(map[string]any{"checkpoints": map[string]bool{"enabled": true}})); err != nil {
		t.Fatal(err)
	}
}

func trustTestProject(t *testing.T, h *Harness, repo string) {
	t.Helper()
	root, err := Root(repo)
	if err != nil {
		t.Fatal(err)
	}
	p := workspaces.Project(root, "git", time.Now())
	if _, err := h.db.Project(p.ID); err != nil {
		if err = h.db.AddProject(p); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := h.db.UpdateProject(p.ID, func(p *model.Project) error { p.AgentTrust = "trusted"; return nil }); err != nil {
		t.Fatal(err)
	}
}

func TestNativeChatFolderTrust(t *testing.T) {
	dir := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	root, err := Root(dir)
	if err != nil {
		t.Fatal(err)
	}
	p := workspaces.Project(root, "git", time.Now())
	if err := h.db.AddProject(p); err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.db.Workspaces(p.ID)
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	for _, agent := range []Provider{{Kind: "claude", ID: "claude"}, {Kind: "codex", ID: "codex"}, {Kind: "acp", ID: "antigravity"}} {
		if err := h.checkChatTrust(agent, root, root, true); err != nil {
			t.Fatalf("legacy project must be pre-trusted for %s: %v", agent.ID, err)
		}
		if err := h.checkChatTrust(agent, root, root, false); !errors.Is(err, errAgentFolderTrustRequired) {
			t.Fatalf("expected trust prompt with automatic trust off for %s: %v", agent.ID, err)
		}
	}
	if _, err := h.db.UpdateProject(p.ID, func(p *model.Project) error {
		p.AgentTrust = "denied"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	antigravity := Provider{Kind: "acp", ID: "antigravity"}
	if err := h.checkChatTrust(antigravity, root, root, true); !errors.Is(err, errAgentFolderTrustRequired) {
		t.Fatal("expected saved opt-out to prompt", err)
	}
	if err := h.checkChatTrust(Provider{Kind: "acp", ID: "another-agent"}, root, root, true); err != nil {
		t.Fatal("unexpected trust gate for another ACP provider", err)
	}
	req := Request{WorkspaceID: workspaces[0].ID}
	req.Path = t.TempDir()
	if err := h.trustAgentFolder(req); err == nil {
		t.Fatal("trusted a different folder")
	}
	req.Path = root
	if err := h.trustAgentFolder(req); err != nil {
		t.Fatal(err)
	}
	if err := h.checkChatTrust(antigravity, root, root, false); err != nil {
		t.Fatal("confirmed folder should remain trusted", err)
	}
	if err := h.checkChatTrust(antigravity, root, t.TempDir(), true); !errors.Is(err, errAgentFolderTrustRequired) {
		t.Fatal("confirmed folder should not trust a different checkout", err)
	}
}
