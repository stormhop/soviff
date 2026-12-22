package api

import (
	"context"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"slices"
	"strings"
	"time"
)

func (h *Harness) ChangeChatHistory(id, turnID, latest string, fork bool) (ThreadSnapshot, error) {
	h.mu.Lock()
	if h.closed || h.db == nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Chat is unavailable")
	}
	snap, err := h.db.GetThread(id)
	if err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	if err = threadWritable(snap.Thread); err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	if snap.Thread.WorkspaceID != "" {
		if _, err = h.availableWorkspace(snap.Thread.WorkspaceID); err != nil {
			h.mu.Unlock()
			return ThreadSnapshot{}, err
		}
	}
	idx := slices.IndexFunc(snap.Turns, func(t model.Turn) bool { return t.ID == turnID && t.Status != "reverted" })
	latestActive := ""
	for i := len(snap.Turns) - 1; i >= 0; i-- {
		if snap.Turns[i].Status != "reverted" {
			latestActive = snap.Turns[i].ID
			break
		}
	}
	if idx < 0 || latest != latestActive || h.active[id] != nil || snap.Thread.RemoteID == "" || len(snap.Queue) > 0 {
		h.mu.Unlock()
		return ThreadSnapshot{}, errors.New("Conversation changed or is still running")
	}
	p, ok := h.findProviderLocked(snap.Thread.Provider)
	if !ok || (p.Kind != "fake" && p.Kind != "codex" && p.Kind != "claude") {
		h.mu.Unlock()
		return ThreadSnapshot{}, provider.ErrUnsupported
	}
	p.Model = snap.Thread.Model
	cfg, err := h.sessionConfigFor(snap.Thread, p)
	if err != nil {
		h.mu.Unlock()
		return ThreadSnapshot{}, err
	}
	ctx, cancel := context.WithTimeout(h.ctx, 30*time.Second)
	h.active[id] = cancel
	h.historyChanges.Store(id, true)
	h.wg.Add(1)
	h.mu.Unlock()
	defer func() {
		cancel()
		h.mu.Lock()
		delete(h.active, id)
		h.historyChanges.Delete(id)
		h.mu.Unlock()
		h.wg.Done()
	}()
	if p.Kind == "claude" {
		var handle string
		if fork {
			handle, err = provider.ClaudeForkCursor(h.db, turnID)
		} else {
			handle, err = h.claudeRewindCursor(cfg, turnID)
		}
		if err != nil {
			return ThreadSnapshot{}, err
		}
		if fork {
			target, err := newID()
			if err != nil {
				return ThreadSnapshot{}, err
			}
			if err = h.db.ForkChat(snap.Thread, target, handle, snap.Turns[idx].Index); err != nil {
				return ThreadSnapshot{}, err
			}
			return h.db.GetThread(target)
		}
		h.pool.Evict(id)
		if _, err = h.db.RewindChat(id, turnID, &handle); err != nil {
			return ThreadSnapshot{}, err
		}
		return h.db.GetThread(id)
	}
	session, err := h.pool.Acquire(ctx, id, h.adapters[p.Kind], cfg, h.sinkFor(id))
	if err != nil {
		return ThreadSnapshot{}, err
	}
	defer h.pool.Release(id, false)
	if fork {
		copier, ok := session.(interface {
			ForkChat(context.Context, string) (string, error)
		})
		if !ok {
			return ThreadSnapshot{}, provider.ErrUnsupported
		}
		remote, err := copier.ForkChat(ctx, turnID)
		if err != nil {
			return ThreadSnapshot{}, err
		}
		newID, err := newID()
		if err != nil {
			return ThreadSnapshot{}, err
		}
		if err = h.db.ForkChat(snap.Thread, newID, remote, snap.Turns[idx].Index); err != nil {
			return ThreadSnapshot{}, err
		}
		return h.db.GetThread(newID)
	}
	rollback, ok := session.(interface {
		RewindChat(context.Context, string) error
	})
	if !ok {
		return ThreadSnapshot{}, provider.ErrUnsupported
	}
	if err = rollback.RewindChat(ctx, turnID); err != nil {
		return ThreadSnapshot{}, err
	}
	if _, err = h.db.MarkTurnsReverted(id, turnID); err != nil {
		return ThreadSnapshot{}, err
	}
	return h.db.GetThread(id)
}

func (h *Harness) claudeRewindCursor(cfg provider.SessionConfig, turnID string) (string, error) {
	configDir := ""
	if cfg.Account != "" && h.store != nil {
		if dir, _, err := accounts.Path(h.store.Dir, "claude", cfg.Account); err == nil {
			configDir = dir
		}
	}
	for _, entry := range cfg.Env {
		if value, ok := strings.CutPrefix(entry, "CLAUDE_CONFIG_DIR="); ok && value != "" {
			configDir = value
			break
		}
	}
	return provider.ClaudeRewindCursorInDir(h.db, turnID, configDir)
}
