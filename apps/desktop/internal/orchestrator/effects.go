package orchestrator

import (
	"context"
	"time"
)

type EffectHandlers struct {
	CancelTurn  func(threadID, reason string)
	StartQueued func(threadID string, msg Effect)
	Checkpoint  func(threadID, turnID, phase string)
	Notify      func(threadID, kind string)
}

func DispatchEffects(effects []Effect, h EffectHandlers) {
	for _, eff := range effects {
		switch eff.Kind {
		case EffectCancelTurn:
			if h.CancelTurn != nil {
				h.CancelTurn(eff.ThreadID, eff.Reason)
			}
		case EffectStartQueued:
			if h.StartQueued != nil {
				h.StartQueued(eff.ThreadID, eff)
			}
		case EffectCheckpoint:
			if h.Checkpoint != nil {
				h.Checkpoint(eff.ThreadID, eff.TurnID, eff.Phase)
			}
		case EffectNotify:
			if h.Notify != nil {
				h.Notify(eff.ThreadID, eff.NotifyKind)
			}
		}
	}
}

func RunWithRetry(
	ctx context.Context,
	enabled bool,
	maxRetries int,
	baseDelay time.Duration,
	fn func(attempt int) error,
	canRetry func() bool,
) error {
	if !enabled || maxRetries <= 0 {
		return fn(0)
	}
	var err error
	for attempt := 0; attempt <= maxRetries; attempt++ {
		err = fn(attempt)
		if err == nil || ctx.Err() != nil {
			return err
		}
		cls := ClassifyError(err, time.Now().UTC())
		if !cls.Transient || attempt == maxRetries || (canRetry != nil && !canRetry()) {
			return err
		}
		delay := baseDelay * time.Duration(1<<attempt)
		if delay <= 0 {
			continue
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
	return err
}
