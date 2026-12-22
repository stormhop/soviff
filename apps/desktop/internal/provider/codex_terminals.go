package provider

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const (
	codexTerminalOutputLimit = 64 * 1024
	codexTerminalStopGrace   = 3 * time.Second
)

var errCodexTerminalsUnsupported = errors.New("This Codex version can't stop background terminals. Update Codex in Settings → Agents")

type codexTerminal struct {
	item       model.Item
	processID  string
	background bool
	output     strings.Builder
	started    time.Time
}

func (s *codexAppSession) itemTurn(localID, fallback string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if turn := s.itemTurns[localID]; turn != "" {
		return turn
	}
	if fallback != "" && localID != "" {
		if s.itemTurns == nil {
			s.itemTurns = map[string]string{}
		}
		s.itemTurns[localID] = fallback
	}
	return fallback
}

func (s *codexAppSession) trackTerminal(it model.Item, raw json.RawMessage) {
	if it.Kind != model.ItemCommand || it.Status != model.ItemInProgress {
		return
	}
	var meta struct {
		ProcessID string `json:"processId"`
		Source    string `json:"source"`
	}
	if json.Unmarshal(raw, &meta) != nil || meta.ProcessID == "" || meta.Source == "unifiedExecInteraction" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.terminals == nil {
		s.terminals = map[string]*codexTerminal{}
	}
	if s.terminals[it.ID] == nil {
		s.terminals[it.ID] = &codexTerminal{item: it, processID: meta.ProcessID, started: time.Now()}
	}
}

func (s *codexAppSession) terminalOutput(localID, delta string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	term := s.terminals[localID]
	if term == nil {
		return
	}
	if room := codexTerminalOutputLimit - term.output.Len(); room > 0 {
		if len(delta) > room {
			delta = delta[:room]
		}
		term.output.WriteString(delta)
	}
}

func (s *codexAppSession) finishTerminal(it model.Item) model.Item {
	s.mu.Lock()
	term := s.terminals[it.ID]
	delete(s.terminals, it.ID)
	s.mu.Unlock()
	if term == nil || !term.background || it.Kind != model.ItemCommand {
		return it
	}
	var payload model.CommandPayload
	if json.Unmarshal(it.Payload, &payload) == nil {
		payload.Background = true
		payload.TaskID = term.processID
		if payload.Output == "" {
			payload.Output = term.output.String()
		}
		if payload.DurationMS == 0 {
			payload.DurationMS = time.Since(term.started).Milliseconds()
		}
		it.Payload, _ = json.Marshal(payload)
	}
	return it
}

func (s *codexAppSession) detachTerminals(turnID string) {
	var updates []model.Item
	s.mu.Lock()
	for _, term := range s.terminals {
		if term.background || term.item.TurnID != turnID {
			continue
		}
		var payload model.CommandPayload
		_ = json.Unmarshal(term.item.Payload, &payload)
		payload.Background = true
		payload.TaskID = term.processID
		payload.Output = term.output.String()
		term.item.Payload, _ = json.Marshal(payload)
		term.background = true
		updates = append(updates, term.item)
	}
	s.mu.Unlock()
	if s.sink == nil {
		return
	}
	for _, it := range updates {
		EmitItemUpdated(s.sink, it)
	}
}

func (s *codexAppSession) BackgroundBusy() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, term := range s.terminals {
		if term.background {
			return true
		}
	}
	for _, child := range s.children {
		if !child.closed {
			return true
		}
	}
	return false
}

func (s *codexAppSession) StopTask(taskID string) error {
	if taskID == "" {
		return ErrTaskUnavailable
	}
	if child := s.childFor(taskID); child != nil {
		return s.stopChild(child)
	}
	s.mu.Lock()
	localID := ""
	for id, term := range s.terminals {
		if term.background && term.processID == taskID {
			localID = id
		}
	}
	thread := s.remoteThreadID
	s.mu.Unlock()
	if localID == "" || thread == "" {
		return ErrTaskUnavailable
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	raw, err := s.call(ctx, "thread/backgroundTerminals/terminate", map[string]string{"threadId": thread, "processId": taskID})
	if errors.Is(err, ErrUnsupported) {
		return errCodexTerminalsUnsupported
	}
	if err != nil {
		return err
	}
	var res struct {
		Terminated bool `json:"terminated"`
	}
	_ = json.Unmarshal(raw, &res)
	grace := codexTerminalStopGrace
	if !res.Terminated {
		grace = 0
	}
	time.AfterFunc(grace, func() { s.closeTerminal(localID, "stopped") })
	return nil
}

func (s *codexAppSession) closeTerminal(localID, reason string) {
	s.mu.Lock()
	term := s.terminals[localID]
	delete(s.terminals, localID)
	s.mu.Unlock()
	if term == nil || s.sink == nil {
		return
	}
	s.completeTerminal(term, reason)
}

func (s *codexAppSession) completeTerminal(term *codexTerminal, reason string) {
	it := term.item
	var payload model.CommandPayload
	_ = json.Unmarshal(it.Payload, &payload)
	payload.Output = term.output.String()
	payload.DurationMS = time.Since(term.started).Milliseconds()
	it.Payload, _ = json.Marshal(payload)
	it.Status = model.ItemFailed
	it.EndedAs = reason
	it.CompletedAt = time.Now().UTC()
	s.sink.ItemCompleted(it)
}

func (s *codexAppSession) stopTerminals(reason string) {
	s.mu.Lock()
	var open []*codexTerminal
	for id, term := range s.terminals {
		if term.background {
			open = append(open, term)
		}
		delete(s.terminals, id)
	}
	s.mu.Unlock()
	if s.sink == nil {
		return
	}
	for _, term := range open {
		s.completeTerminal(term, reason)
	}
}
