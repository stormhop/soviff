package api

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
)

const (
	usageLimitContinueBuffer = 15 * time.Second
	maxChatRetryAge          = 24 * time.Hour
)

func chatRetryTime(snap ThreadSnapshot, now time.Time) (string, time.Time, bool) {
	id, at, _, ok := chatRetryDetails(snap, now)
	return id, at, ok
}

func chatRetryDetails(snap ThreadSnapshot, now time.Time) (string, time.Time, model.ErrorPayload, bool) {
	if snap.Thread.Archived || snap.Thread.Status != model.ThreadFailed || len(snap.Turns) == 0 {
		return "", time.Time{}, model.ErrorPayload{}, false
	}
	last := snap.Turns[len(snap.Turns)-1]
	if snap.Thread.UsageLimitCancelledTurnID == last.ID {
		return "", time.Time{}, model.ErrorPayload{}, false
	}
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
		if err == nil && at.After(last.StartedAt) && now.Sub(at) <= maxChatRetryAge {
			return last.ID, at, e, true
		}
	}
	return "", time.Time{}, model.ErrorPayload{}, false
}

func (h *Harness) cancelChatRetryLocked(threadID string) {
	if h.retryCancels == nil {
		return
	}
	if cancel, ok := h.retryCancels[threadID]; ok {
		cancel()
		delete(h.retryCancels, threadID)
	}
}

func (h *Harness) CancelChatAutoContinue(threadID string) error {
	h.mu.Lock()
	h.cancelChatRetryLocked(threadID)
	h.mu.Unlock()
	if h.db == nil {
		return errors.New("Thread store is unavailable")
	}
	snap, err := h.db.GetThread(threadID)
	if err != nil {
		return err
	}
	lastTurnID := ""
	if len(snap.Turns) > 0 {
		lastTurnID = snap.Turns[len(snap.Turns)-1].ID
	}
	_, _, err = h.db.UpdateThread(threadID, func(t *model.Thread) error {
		t.UsageLimitAutoAt = ""
		if lastTurnID != "" {
			t.UsageLimitCancelledTurnID = lastTurnID
		}
		return nil
	})
	return err
}

func (h *Harness) clearUsageLimitMeta(threadID string) {
	if h.db == nil {
		return
	}
	_, _, _ = h.db.UpdateThread(threadID, func(t *model.Thread) error {
		if t.UsageLimitResetAt == "" && t.UsageLimitAutoAt == "" && t.UsageLimitWindow == "" && t.UsageLimitAccount == "" {
			return nil
		}
		t.UsageLimitResetAt = ""
		t.UsageLimitWindow = ""
		t.UsageLimitAccount = ""
		t.UsageLimitAutoAt = ""
		return nil
	})
}

func (h *Harness) scheduleChatRetry(snap ThreadSnapshot) {
	if h.orchestration != nil && h.orchestration.HasActiveDispatch(snap.Thread.ID) {
		return
	}
	turn, at, payload, ok := chatRetryDetails(snap, time.Now())
	if !ok || h.closed {
		return
	}
	autoEnabled := h.appSettingsLocked().ChatAutoContinue
	targetAt := at.Add(usageLimitContinueBuffer)
	if time.Until(at) <= 0 {
		targetAt = time.Now().Add(2 * time.Second)
	}
	if h.db != nil {
		autoStr := ""
		if autoEnabled {
			autoStr = targetAt.UTC().Format(time.RFC3339)
		}
		_, _, _ = h.db.UpdateThread(snap.Thread.ID, func(t *model.Thread) error {
			t.UsageLimitResetAt = payload.ResetAt
			t.UsageLimitWindow = payload.Window
			t.UsageLimitAccount = payload.Account
			t.UsageLimitAutoAt = autoStr
			return nil
		})
	}
	if !autoEnabled {
		return
	}
	h.cancelChatRetryLocked(snap.Thread.ID)
	if h.retryCancels == nil {
		h.retryCancels = map[string]context.CancelFunc{}
	}
	retryCtx, cancel := context.WithCancel(h.ctx)
	h.retryCancels[snap.Thread.ID] = cancel
	h.wg.Add(1)
	go func() {
		defer h.wg.Done()
		defer func() {
			h.mu.Lock()
			if retryCtx.Err() == nil {
				delete(h.retryCancels, snap.Thread.ID)
			}
			h.mu.Unlock()
			cancel()
		}()
		waitForChatRetry(retryCtx, targetAt, func() {
			h.dispatchAutoContinue(retryCtx, snap.Thread.ID, snap.Thread.Repo, turn)
		})
	}()
}

func (h *Harness) dispatchAutoContinue(ctx context.Context, threadID, repo, turn string) {
	for attempt := 0; attempt < 5; attempt++ {
		if ctx.Err() != nil {
			return
		}
		_, err := h.sendThread(ThreadSendRequest{ID: threadID, Repo: repo, Prompt: "continue"}, turn)
		if err == nil {
			return
		}
		if !errors.Is(err, orchestrator.ErrGitWriteInProgress) {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(attempt+1) * 5 * time.Second):
		}
	}
}

func (h *Harness) retriggerAccountRetries(providerKind string) {
	if h.db == nil {
		return
	}
	list, err := h.db.ListThreads("", false)
	if err != nil {
		return
	}
	for _, t := range list.Threads {
		if t.Status != model.ThreadFailed || t.UsageLimitResetAt == "" {
			continue
		}
		if at, err := time.Parse(time.RFC3339, t.UsageLimitResetAt); err == nil && time.Since(at) > maxChatRetryAge {
			continue
		}
		h.mu.Lock()
		p, ok := h.findProviderLocked(t.Provider)
		h.mu.Unlock()
		if !ok || (p.Kind != providerKind && p.ID != providerKind) {
			continue
		}
		snap, err := h.db.GetThread(t.ID)
		if err != nil || len(snap.Turns) == 0 {
			continue
		}
		lastTurnID := snap.Turns[len(snap.Turns)-1].ID
		h.mu.Lock()
		h.cancelChatRetryLocked(t.ID)
		auto := h.appSettingsLocked().ChatAutoContinue
		h.mu.Unlock()
		h.clearUsageLimitMeta(t.ID)
		if auto && snap.Thread.UsageLimitCancelledTurnID != lastTurnID {
			h.wg.Add(1)
			go func(threadID, repo, turnID string) {
				defer h.wg.Done()
				h.dispatchAutoContinue(h.ctx, threadID, repo, turnID)
			}(t.ID, t.Repo, lastTurnID)
		}
	}
}

func waitForChatRetry(ctx context.Context, at time.Time, resume func()) {
	d := time.Until(at)
	if d < 0 {
		d = 0
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-timer.C:
		if ctx.Err() == nil {
			resume()
		}
	}
}
