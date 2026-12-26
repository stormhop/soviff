package provider

import (
	"context"
	"encoding/json"
	"errors"
)

func (s *codexAppSession) lastChatTurnID(local, thread string) (string, error) {
	if s.cfg.Turns != nil {
		if id, err := s.cfg.Turns.ProviderTurn(local, thread+codexLastTurnSuffix); err == nil && id != "" {
			return id, nil
		}
		return s.cfg.Turns.ProviderTurn(local, thread)
	}
	s.mu.Lock()
	id := s.turns[local+codexLastTurnSuffix]
	s.mu.Unlock()
	if id != "" {
		return id, nil
	}
	return s.chatTurnID(local, thread)
}

func (s *codexAppSession) chatTurnID(local, thread string) (string, error) {
	if s.cfg.Turns != nil {
		return s.cfg.Turns.ProviderTurn(local, thread)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if id := s.turns[local]; id != "" {
		return id, nil
	}
	return "", errors.New("Provider turn is unavailable")
}

func (s *codexAppSession) visitChatTurns(ctx context.Context, thread string, visit func(string) bool) error {
	var cursor *string
	seen := map[string]bool{}
	for {
		data, err := s.call(ctx, "thread/turns/list", map[string]any{"threadId": thread, "cursor": cursor, "sortDirection": "desc", "limit": 100})
		if err != nil {
			return err
		}
		var page struct {
			Data       []struct{ ID string }
			NextCursor *string
		}
		if json.Unmarshal(data, &page) != nil || page.Data == nil {
			return errors.New("Invalid provider history page")
		}
		for _, turn := range page.Data {
			if turn.ID == "" {
				return errors.New("Invalid provider turn")
			}
			if visit(turn.ID) {
				return nil
			}
		}
		cursor = page.NextCursor
		if cursor == nil {
			return nil
		}
		if *cursor == "" || seen[*cursor] {
			return errors.New("Invalid provider history cursor")
		}
		seen[*cursor] = true
	}
}

func (s *codexAppSession) RewindChat(ctx context.Context, turn string) error {
	s.mu.Lock()
	thread := s.remoteThreadID
	s.mu.Unlock()
	target, err := s.chatTurnID(turn, thread)
	if err != nil {
		return err
	}
	data, err := s.call(ctx, "thread/read", map[string]any{"threadId": thread, "includeTurns": false})
	if err != nil {
		return err
	}
	var metadata struct {
		Thread struct {
			ID, HistoryMode string
			Status          struct{ Type string }
		}
	}
	if json.Unmarshal(data, &metadata) != nil || metadata.Thread.ID != thread || metadata.Thread.HistoryMode == "legacy" || metadata.Thread.Status.Type != "idle" {
		return errors.New("Provider history is unavailable or still running")
	}
	found, retained := false, ""
	err = s.visitChatTurns(ctx, thread, func(id string) bool {
		if found {
			retained = id
			return true
		}
		found = id == target
		return false
	})
	if err != nil {
		return err
	}
	if !found {
		return errors.New("Prompt is no longer in the provider history")
	}
	reply, revertErr := s.call(ctx, "thread/revert", map[string]any{"threadId": thread, "beforeTurnId": target})
	if revertErr == nil {
		var result struct{ Thread struct{ ID string } }
		if json.Unmarshal(reply, &result) != nil || result.Thread.ID != thread {
			return errors.New("Invalid provider rewind response")
		}
	}
	newest := ""
	if err = s.visitChatTurns(ctx, thread, func(id string) bool { newest = id; return true }); err != nil {
		return err
	}
	if newest != retained {
		if revertErr != nil {
			return revertErr
		}
		return errors.New("Provider did not confirm the retained conversation")
	}
	return nil
}
