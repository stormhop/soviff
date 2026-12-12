package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func TestOrchestratorQueueAutoDrainAndPersistenceAcrossRestart(t *testing.T) {
	d := repo(t)
	firstEntered := make(chan struct{})
	releaseFirst := make(chan struct{})
	var calls atomic.Int32

	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()

	p := installScriptAgent(t, h, func(ctx context.Context, _ provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
		if calls.Add(1) == 1 {
			close(firstEntered)
			<-releaseFirst
			scriptReply(sink, in.TurnID, "First done.")
			return nil
		}
		scriptReply(sink, in.TurnID, "Queued done.")
		return nil
	})

	started, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: p.ID, Prompt: "First prompt"})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-firstEntered:
	case <-time.After(3 * time.Second):
		t.Fatal("first turn did not start")
	}

	queuedSnap, err := h.SendThread(ThreadSendRequest{Repo: d, ID: started.Thread.ID, Provider: p.ID, Prompt: "Second queued prompt", Delivery: "queue"})
	if err != nil {
		t.Fatalf("expected enqueue during active turn, got error: %v", err)
	}
	if len(queuedSnap.Queue) != 1 || queuedSnap.Queue[0].Prompt != "Second queued prompt" {
		t.Fatalf("unexpected queue: %+v", queuedSnap.Queue)
	}

	close(releaseFirst)

	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		snap, err := h.GetThread(started.Thread.ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(snap.Turns) == 2 && snap.Thread.Status == model.ThreadCompleted && len(snap.Queue) == 0 {
			foundFirst := false
			foundSecond := false
			for _, it := range snap.Items {
				if it.Kind == model.ItemAssistantMessage {
					var mp model.MessagePayload
					if json.Unmarshal(it.Payload, &mp) == nil {
						if mp.Text == "First done." {
							foundFirst = true
						}
						if mp.Text == "Queued done." {
							foundSecond = true
						}
					}
				}
			}
			if !foundFirst || !foundSecond {
				t.Fatalf("missing assistant replies: first=%v second=%v items=%+v", foundFirst, foundSecond, snap.Items)
			}
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	snap, _ := h.GetThread(started.Thread.ID)
	t.Fatalf("queued turn did not auto-drain: turns=%d status=%s queue=%d", len(snap.Turns), snap.Thread.Status, len(snap.Queue))
}

func TestOrchestratorRestartRecoveryPreservesQueueAndMarksStopped(t *testing.T) {
	d := repo(t)
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)

	th, _, err := h.DB().CreateThread(model.Thread{
		ID:       "recover-t1",
		Repo:     d,
		Title:    "Crash recovery",
		Provider: "codex",
		Model:    "gpt-5",
		Status:   model.ThreadRunning,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := h.DB().StartTurn(
		model.Turn{ID: "recover-turn-1", ThreadID: th.ID},
		model.Item{},
		"codex",
		"gpt-5",
		model.TurnSettings{Mode: "auto"},
	); err != nil {
		t.Fatal(err)
	}
	if _, err := h.DB().EnqueueMessage(model.QueuedMessage{
		ID:       "recover-q1",
		ThreadID: th.ID,
		Prompt:   "Survives restart",
	}); err != nil {
		t.Fatal(err)
	}
	h.Close()

	h2 := NewHarness(st)
	defer h2.Close()

	snap, err := h2.GetThread(th.ID)
	if err != nil {
		t.Fatal(err)
	}
	if snap.Thread.Status != model.ThreadStopped {
		t.Fatalf("expected stopped after restart recovery, got %s", snap.Thread.Status)
	}
	if len(snap.Turns) != 1 || snap.Turns[0].Status != "stopped" {
		t.Fatalf("expected stopped turn after recovery, got %+v", snap.Turns)
	}
	if len(snap.Queue) != 1 || snap.Queue[0].Prompt != "Survives restart" {
		t.Fatalf("expected queue to survive restart, got %+v", snap.Queue)
	}
}

func TestContinueThreadWithLegacyLimits(t *testing.T) {
	d := repo(t)
	var calls atomic.Int32
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	p := installScriptAgent(t, h, func(_ context.Context, _ provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
		calls.Add(1)
		scriptReply(sink, in.TurnID, "Done.")
		return nil
	})
	thread, _, err := h.DB().CreateThread(model.Thread{ID: "legacy", Repo: d, Provider: p.ID, Model: p.Model, Status: model.ThreadPaused})
	if err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(st.Dir, "soviff.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("UPDATE threads SET settings_json=? WHERE id=?", `{"mode":"ask","maxTurns":1,"maxMinutes":1,"budgetUSD":0.01,"pauseOnLimit":true}`, thread.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := h.ContinueThread(thread.ID); err != nil {
		t.Fatal(err)
	}
	snap := waitThread(t, h, thread.ID)
	if snap.Thread.Status != model.ThreadCompleted || calls.Load() != 1 {
		t.Fatalf("status %s after %d turns", snap.Thread.Status, calls.Load())
	}
}

func TestOrchestratorTransientRetryAndQuotaClassification(t *testing.T) {
	d := repo(t)
	var transientCalls atomic.Int32
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	h.retryDelay = 2 * time.Millisecond
	defer h.Close()

	p := installScriptAgent(t, h, func(_ context.Context, _ provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
		if strings.Contains(in.Prompt, "quota-test") {
			return errors.New("429 rate limit exceeded, retry-after: 60s")
		}
		if strings.Contains(in.Prompt, "partial-test") {
			scriptReply(sink, in.TurnID, "Half an answer")
			return errors.New("stream disconnected before completion: connection reset by peer")
		}
		if transientCalls.Add(1) <= 2 {
			return errors.New("503 service unavailable")
		}
		scriptReply(sink, in.TurnID, "Recovered after retry.")
		return nil
	})

	retryStart, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: p.ID, Prompt: "transient-test"})
	if err != nil {
		t.Fatal(err)
	}
	retryDone := waitThread(t, h, retryStart.Thread.ID)
	if retryDone.Thread.Status != model.ThreadCompleted {
		t.Fatalf("expected completed after transient retries, got %s", retryDone.Thread.Status)
	}
	if transientCalls.Load() != 3 {
		t.Fatalf("expected 3 attempts, got %d", transientCalls.Load())
	}

	quotaStart, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: p.ID, Prompt: "quota-test"})
	if err != nil {
		t.Fatal(err)
	}
	quotaDone := waitThread(t, h, quotaStart.Thread.ID)
	if quotaDone.Thread.Status != model.ThreadFailed {
		t.Fatalf("expected failed on quota error, got %s", quotaDone.Thread.Status)
	}
	foundQuota := false
	for _, it := range quotaDone.Items {
		if it.Kind == model.ItemError {
			var ep model.ErrorPayload
			if json.Unmarshal(it.Payload, &ep) == nil && ep.Code == "usage_limit" && ep.ResetAt != "" {
				foundQuota = true
			}
		}
	}
	if !foundQuota {
		t.Fatalf("expected usage_limit error item with resetAt, got items: %+v", quotaDone.Items)
	}

	partialStart, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: p.ID, Prompt: "partial-test"})
	if err != nil {
		t.Fatal(err)
	}
	partialDone := waitThread(t, h, partialStart.Thread.ID)
	shownCause := false
	for _, it := range partialDone.Items {
		var ep model.ErrorPayload
		if it.Kind == model.ItemError && json.Unmarshal(it.Payload, &ep) == nil && strings.Contains(ep.Message, "connection reset by peer") && ep.Code == "transient" {
			shownCause = true
		}
	}
	if partialDone.Thread.Status != model.ThreadFailed || len(partialDone.Turns) != 1 || !shownCause {
		t.Fatalf("a turn with partial output must fail once with its real cause, got %s %+v", partialDone.Thread.Status, partialDone.Items)
	}
}

func TestOrchestratorSlashCommandsOnServer(t *testing.T) {
	d := repo(t)
	var seenPrompt, seenMode atomic.Value
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	srv := &API{Store: st, Harness: h}
	if _, err := srv.SetSettings(json.RawMessage(`{"testCommand":"go test ./internal/orchestrator"}`)); err != nil {
		t.Fatal(err)
	}
	p := installScriptAgent(t, h, func(_ context.Context, _ provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
		seenPrompt.Store(in.Prompt)
		seenMode.Store(in.Settings.Mode)
		scriptReply(sink, in.TurnID, "Done.")
		return nil
	})

	s1, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: p.ID, Prompt: "/plan inspect architecture"})
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, h, s1.Thread.ID)
	if mode, _ := seenMode.Load().(string); mode != "plan" {
		t.Fatalf("expected /plan to run the turn in plan mode, got %q", mode)
	}

	s2, err := h.SendThread(ThreadSendRequest{Repo: d, ID: s1.Thread.ID, Provider: p.ID, Prompt: "/test"})
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, h, s2.Thread.ID)
	got, _ := seenPrompt.Load().(string)
	if !strings.Contains(got, "go test ./internal/orchestrator") {
		t.Fatalf("expected /test to include project testCommand, got %q", got)
	}
}
