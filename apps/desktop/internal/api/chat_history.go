package api

import (
	"context"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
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
	cfg, err := h.sessionConfigFor(snap.Thread, p, h.keys[p.ID])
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
			configDir := ""
			if cfg.Account != "" && h.store != nil {
				if dir, _, pathErr := accounts.Path(h.store.Dir, "claude", cfg.Account); pathErr == nil {
					configDir = dir
				}
			}
			for _, envEntry := range cfg.Env {
				if val, ok := strings.CutPrefix(envEntry, "CLAUDE_CONFIG_DIR="); ok && val != "" {
					configDir = val
					break
				}
			}
			handle, err = provider.ClaudeRewindCursorInDir(h.db, turnID, configDir)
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
	session, err := h.pool.Acquire(ctx, id, h.adapters[p.Kind], cfg, &threadSink{h: h, threadID: id})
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

func (h *Harness) HandoffChat(id, target string) (ThreadSnapshot, error) {
	snap, err := h.GetThread(id)
	if err != nil {
		return ThreadSnapshot{}, err
	}
	if err = threadWritable(snap.Thread); err != nil {
		return ThreadSnapshot{}, err
	}
	h.mu.Lock()
	targetProvider, found := h.findProviderLocked(target)
	h.mu.Unlock()
	if !found {
		return ThreadSnapshot{}, errors.New("Agent not found")
	}
	target = targetProvider.ID
	if target == snap.Thread.Provider {
		return ThreadSnapshot{}, errors.New("Choose a different agent")
	}
	retained := map[string]bool{}
	for _, turn := range snap.Turns {
		retained[turn.ID] = turn.Status != "reverted"
	}
	history := make([]model.Item, 0, len(snap.Items))
	for _, item := range snap.Items {
		if retained[item.TurnID] {
			history = append(history, item)
		}
	}
	chat, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: snap.Thread.WorkspaceID, Provider: target, Title: snap.Thread.Title + " (handoff)"})
	if err != nil {
		return ThreadSnapshot{}, err
	}
	if len(history) == 0 {
		return h.GetThread(chat.ID)
	}
	summary := transcriptHandoffSummary(snap.Thread, history)
	result, err := h.SendThread(ThreadSendRequest{ID: chat.ID, Repo: chat.Repo, Provider: target, Prompt: "Continue this conversation.\n\n" + summary})
	if err != nil {
		if empty, e := h.GetThread(chat.ID); e == nil && len(empty.Turns) == 0 {
			_, _ = h.db.DeleteThread(chat.ID)
		}
	}
	return result, err
}
