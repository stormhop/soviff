package api

import (
	"context"
	"encoding/json"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"time"
)

func chatRetryTime(snap ThreadSnapshot, now time.Time) (string, time.Time, bool) {
	if snap.Thread.Archived || snap.Thread.Status != model.ThreadFailed || len(snap.Turns) == 0 {
		return "", time.Time{}, false
	}
	last := snap.Turns[len(snap.Turns)-1]
	for i := len(snap.Items) - 1; i >= 0; i-- {
		it := snap.Items[i]
		if it.Kind != model.ItemError || it.TurnID != last.ID {
			continue
		}
		var e model.ErrorPayload
		if json.Unmarshal(it.Payload, &e) != nil || e.Code != "usage_limit" {
			continue
		}
		at, err := time.Parse(time.RFC3339, e.ResetAt)
		if err == nil && at.After(last.StartedAt) && now.Sub(at) <= 24*time.Hour {
			return last.ID, at, true
		}
	}
	return "", time.Time{}, false
}

func (h *Harness) scheduleChatRetry(snap ThreadSnapshot) {
	turn, at, ok := chatRetryTime(snap, time.Now())
	if !ok || !h.appSettingsLocked().ChatAutoContinue || h.closed {
		return
	}
	h.wg.Add(1)
	go func() {
		defer h.wg.Done()
		waitForChatRetry(h.ctx, at, func() {
			_, _ = h.sendThread(ThreadSendRequest{ID: snap.Thread.ID, Repo: snap.Thread.Repo, Prompt: "continue"}, turn)
		})
	}()
}

func waitForChatRetry(ctx context.Context, at time.Time, resume func()) {
	timer := time.NewTimer(time.Until(at))
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-timer.C:
		if ctx.Err() == nil {
			resume()
		}
	}
}
