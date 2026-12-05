package api

import (
	"context"
	"encoding/json"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestChatRetryWindow(t *testing.T) {
	start := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	at := start.Add(time.Hour)
	payload, _ := json.Marshal(model.ErrorPayload{Code: "usage_limit", ResetAt: at.Format(time.RFC3339)})
	snap := ThreadSnapshot{Thread: Thread{Status: model.ThreadFailed}, Turns: []model.Turn{{ID: "one", StartedAt: start}}, Items: []model.Item{{TurnID: "one", Kind: model.ItemError, Payload: payload}}}
	if id, reset, ok := chatRetryTime(snap, start); !ok || id != "one" || reset != at {
		t.Fatal(id, reset, ok)
	}
	if _, _, ok := chatRetryTime(snap, at.Add(25*time.Hour)); ok {
		t.Fatal("expired reset")
	}
	snap.Turns = append(snap.Turns, model.Turn{ID: "two", StartedAt: at})
	if _, _, ok := chatRetryTime(snap, at); ok {
		t.Fatal("retried a previous turn")
	}
}

func TestChatRetryTimer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		var resumed atomic.Int32
		at := time.Now().Add(time.Hour)
		go waitForChatRetry(ctx, at, func() { resumed.Add(1) })
		synctest.Wait()
		time.Sleep(59 * time.Minute)
		synctest.Wait()
		if resumed.Load() != 0 {
			t.Fatal("early continuation")
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		if resumed.Load() != 1 {
			t.Fatal("expected one continuation")
		}
		go waitForChatRetry(ctx, time.Now().Add(time.Hour), func() { resumed.Add(1) })
		cancel()
		synctest.Wait()
		if resumed.Load() != 1 {
			t.Fatal("continued after shutdown")
		}
	})
}

func TestChatRetryReplacementStaysCancellable(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := NewHarness(nil)
		start := time.Now()
		payload, _ := json.Marshal(model.ErrorPayload{Code: "usage_limit", ResetAt: start.Add(time.Hour).UTC().Format(time.RFC3339)})
		snap := ThreadSnapshot{
			Thread: Thread{ID: "chat", Status: model.ThreadFailed},
			Turns:  []model.Turn{{ID: "one", StartedAt: start}},
			Items:  []model.Item{{TurnID: "one", Kind: model.ItemError, Payload: payload}},
		}
		h.mu.Lock()
		h.scheduleChatRetry(snap)
		h.scheduleChatRetry(snap)
		h.mu.Unlock()
		synctest.Wait()
		h.mu.Lock()
		_, pending := h.retryCancels["chat"]
		h.mu.Unlock()
		if !pending {
			t.Fatal("the replacement auto-continue lost its cancel handle")
		}
		h.mu.Lock()
		h.cancelChatRetryLocked("chat")
		h.mu.Unlock()
		synctest.Wait()
		h.cancel()
		h.wg.Wait()
	})
}
