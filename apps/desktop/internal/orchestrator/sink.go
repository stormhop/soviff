package orchestrator

import (
	"encoding/json"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
)

type Sink struct {
	db *dbstore.Store
}

func NewSink(db *dbstore.Store) *Sink {
	return &Sink{db: db}
}

func (s *Sink) Store() *dbstore.Store {
	return s.db
}

func (s *Sink) CommitDecision(dec Decision) error {
	if s.db == nil || dec.Err != nil {
		return dec.Err
	}
	if dec.Queued != nil {
		_, err := s.db.EnqueueMessage(*dec.Queued)
		return err
	}
	for _, ev := range dec.Events {
		switch ev.Type {
		case model.EventUsageUpdated:
			var u model.Usage
			if json.Unmarshal(ev.Data, &u) == nil {
				if _, err := s.db.UpdateUsage(ev.ThreadID, ev.TurnID, u); err != nil {
					return err
				}
			}
		case model.EventThreadStatus:
			var st model.ThreadStatusEventData
			if json.Unmarshal(ev.Data, &st) == nil {
				if _, err := s.db.SetThreadStatus(ev.ThreadID, st.Status); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func (s *Sink) CommitTurnStart(turn model.Turn, userItem model.Item, providerID, modelName string, settings model.TurnSettings) (model.Turn, error) {
	if s.db == nil {
		return turn, nil
	}
	out, _, err := s.db.StartTurn(turn, userItem, providerID, modelName, settings)
	return out, err
}

func (s *Sink) CommitTurnComplete(threadID, turnID string, dec Decision) (*model.QueuedMessage, error) {
	if s.db == nil {
		return nil, nil
	}
	for _, ev := range dec.Events {
		switch ev.Type {
		case model.EventItemCompleted:
			var it model.Item
			if json.Unmarshal(ev.Data, &it) == nil && it.Kind == model.ItemError {
				_, _ = s.db.RecordCompletedItem(threadID, it)
			}
		}
	}

	var usage model.Usage
	turnStatus := "completed"
	for _, ev := range dec.Events {
		if ev.Type == model.EventTurnCompleted {
			var tr model.Turn
			if json.Unmarshal(ev.Data, &tr) == nil && tr.Status != "" {
				turnStatus = tr.Status
				usage = tr.Usage
			}
		}
	}

	if _, err := s.db.CompleteTurn(threadID, turnID, turnStatus, dec.Next.Thread.Status, usage); err != nil {
		return nil, err
	}

	if dec.Next.Thread.QueuePaused {
		_ = s.db.SetQueuePause(threadID, true, dec.Next.Thread.QueuePauseReason)
	}

	for _, eff := range dec.Effects {
		if eff.Kind == EffectStartQueued && eff.Queued != nil {
			popped, ok, err := s.db.PopQueuedMessageByID(threadID, eff.Queued.ID)
			if err != nil {
				return nil, err
			}
			if ok {
				return &popped, nil
			}
		}
	}
	return nil, nil
}
