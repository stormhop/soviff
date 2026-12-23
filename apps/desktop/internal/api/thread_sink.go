package api

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
)

const deltaFlushInterval = 60 * time.Millisecond

type threadSink struct {
	h        *Harness
	threadID string
	emitted  sync.Map
	writeMu  sync.Mutex
	deltaMu  sync.Mutex
	pending  []dbstore.ItemDelta
	timer    *time.Timer
	flushed  time.Time
}

type backgroundTurn struct {
	id     string
	ctx    context.Context
	cancel context.CancelFunc
}

func (h *Harness) sinkFor(threadID string) *threadSink {
	sink, _ := h.sinks.LoadOrStore(threadID, &threadSink{h: h, threadID: threadID})
	return sink.(*threadSink)
}

func (s *threadSink) markEmitted(turnID string) {
	if turnID != "" {
		s.emitted.Store(turnID, true)
	}
}

func (s *threadSink) emittedFor(turnID string) bool {
	_, ok := s.emitted.Load(turnID)
	return ok
}

func (s *threadSink) ItemStarted(item model.Item) {
	s.markEmitted(item.TurnID)
	s.flushDeltas()
	if s.h.db != nil {
		_, _ = s.h.db.StartItem(s.threadID, item)
	}
}

func (s *threadSink) ItemDelta(turnID, itemID, delta string) {
	if s.h.db == nil || delta == "" {
		return
	}
	s.markEmitted(turnID)
	s.deltaMu.Lock()
	defer s.deltaMu.Unlock()
	if n := len(s.pending); n > 0 && s.pending[n-1].ItemID == itemID {
		s.pending[n-1].Delta += delta
	} else {
		s.pending = append(s.pending, dbstore.ItemDelta{TurnID: turnID, ItemID: itemID, Delta: delta})
	}
	if s.timer == nil {
		s.timer = time.AfterFunc(max(0, deltaFlushInterval-time.Since(s.flushed)), s.flushDeltas)
	}
}

func (s *threadSink) flushDeltas() {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	s.deltaMu.Lock()
	pending := s.pending
	s.pending = nil
	if len(pending) > 0 {
		s.flushed = time.Now()
	}
	if s.timer != nil {
		s.timer.Stop()
		s.timer = nil
	}
	s.deltaMu.Unlock()
	if len(pending) == 0 || s.h.db == nil {
		return
	}
	_, _ = s.h.db.AppendItemDeltas(s.threadID, pending)
}

func (s *threadSink) ItemUpdated(item model.Item) {
	s.markEmitted(item.TurnID)
	s.flushDeltas()
	if s.h.db != nil {
		_, _ = s.h.db.UpdateItem(s.threadID, item)
	}
}

func (s *threadSink) ItemCompleted(item model.Item) {
	s.markEmitted(item.TurnID)
	s.flushDeltas()
	if s.h.db != nil {
		_, _ = s.h.db.CompleteItem(s.threadID, item)
	}
}

func (s *threadSink) BeginBackgroundTurn(reason string) (string, error) {
	return s.h.beginBackgroundTurn(s.threadID, reason)
}

func (s *threadSink) EndBackgroundTurn(turnID string, err error) {
	s.flushDeltas()
	s.h.endBackgroundTurn(s.threadID, turnID, err)
}

func (h *Harness) beginBackgroundTurn(threadID, reason string) (string, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed || h.db == nil || h.sink == nil || h.active[threadID] != nil {
		return "", provider.ErrTurnBusy
	}
	snap, err := h.db.GetThreadState(threadID)
	if err != nil {
		return "", err
	}
	turnID, err := newID()
	if err != nil {
		return "", err
	}
	itemID, err := newID()
	if err != nil {
		return "", err
	}
	payload, _ := json.Marshal(model.StatusPayload{Kind: "background", Label: reason})
	settings := snap.Thread.Settings
	settings.Plan = false
	if _, err := h.sink.CommitTurnStart(
		model.Turn{ID: turnID, ThreadID: threadID, WorkingAt: time.Now().UTC()},
		model.Item{ID: itemID, TurnID: turnID, Kind: model.ItemStatusNotice, Status: model.ItemCompleted, Payload: payload},
		snap.Thread.Provider,
		snap.Thread.Model,
		settings,
	); err != nil {
		return "", err
	}
	ctx, cancel := context.WithCancel(h.ctx)
	h.backgroundTurns[threadID] = backgroundTurn{id: turnID, ctx: ctx, cancel: cancel}
	h.active[threadID] = func() {
		cancel()
		if sess := h.pool.Get(threadID); sess != nil {
			_ = sess.Interrupt()
		}
	}
	h.activeWorkspaces[threadID] = threadWorkspace(snap.Thread)
	h.syncAwakeLocked()
	h.wg.Add(1)
	return turnID, nil
}

func (h *Harness) endBackgroundTurn(threadID, turnID string, runErr error) {
	h.mu.Lock()
	bt, ok := h.backgroundTurns[threadID]
	if !ok || bt.id != turnID {
		h.mu.Unlock()
		return
	}
	delete(h.backgroundTurns, threadID)
	snap, snapErr := h.db.GetThreadState(threadID)
	kind := ""
	if snapErr == nil {
		if p, found := h.findProviderLocked(snap.Thread.Provider); found {
			kind = p.Kind
		}
	}
	h.mu.Unlock()
	defer h.wg.Done()
	canceled := bt.ctx.Err() != nil
	bt.cancel()
	if snapErr != nil {
		h.mu.Lock()
		delete(h.active, threadID)
		delete(h.activeWorkspaces, threadID)
		h.syncAwakeLocked()
		h.mu.Unlock()
		return
	}
	account := ""
	if kind != "" {
		account, _, _ = h.db.GetSetting("thread-account/" + threadID + "/" + kind)
	}
	h.finishTurn(snap.Thread, turnID, kind, account, runErr, canceled, false)
}

func (h *Harness) StopBackgroundItem(threadID, itemID string) error {
	if h.db == nil {
		return errors.New("Agent harness is unavailable")
	}
	it, err := h.db.GetItem(threadID, itemID)
	if err != nil {
		return err
	}
	if it.Status != model.ItemInProgress {
		return errors.New("This task has already finished")
	}
	var payload struct {
		TaskID string `json:"taskId"`
	}
	_ = json.Unmarshal(it.Payload, &payload)
	stopper, ok := h.pool.Get(threadID).(interface{ StopTask(string) error })
	if !ok || payload.TaskID == "" {
		return errors.New("This agent can't stop the task from Soviff")
	}
	return stopper.StopTask(payload.TaskID)
}
