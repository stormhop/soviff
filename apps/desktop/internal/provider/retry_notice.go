package provider

import (
	"encoding/json"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type retryNotice struct {
	mu      sync.Mutex
	turnID  string
	itemID  string
	attempt int
}

func (r *retryNotice) show(sink Sink, turnID string, attempt, maxAttempts int, reason string) {
	if sink == nil || turnID == "" {
		return
	}
	r.mu.Lock()
	if attempt <= 0 {
		attempt = 1
		if r.turnID == turnID {
			attempt = r.attempt + 1
		}
	} else if r.turnID == turnID && attempt <= r.attempt {
		r.itemID = ""
	}
	if r.itemID == "" || r.turnID != turnID {
		r.itemID = NewID()
	}
	r.turnID = turnID
	r.attempt = attempt
	id := r.itemID
	r.mu.Unlock()

	detail := "attempt " + strconv.Itoa(attempt)
	if maxAttempts > 0 {
		detail += " of " + strconv.Itoa(maxAttempts)
	}
	if reason = strings.TrimSpace(reason); reason != "" {
		if len(reason) > 300 {
			reason = reason[:300] + "…"
		}
		detail += " · " + reason
	}
	payload, _ := json.Marshal(model.StatusPayload{Kind: "retry", Label: "Retrying request", Detail: detail})
	sink.ItemCompleted(model.Item{
		ID:          id,
		TurnID:      turnID,
		Kind:        model.ItemStatusNotice,
		Status:      model.ItemCompleted,
		CompletedAt: time.Now().UTC(),
		Payload:     payload,
	})
}
