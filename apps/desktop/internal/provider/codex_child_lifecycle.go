package provider

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const childActivityInterval = time.Minute

func (c *codexChild) finish(status string) {
	now := time.Now().UTC()
	c.closed = true
	c.turnID = ""
	c.payload.Status = status
	c.payload.NeedsYou = false
	c.payload.CompletedAt = now.Format(time.RFC3339)
	if started, err := time.Parse(time.RFC3339, c.payload.StartedAt); err == nil {
		c.payload.DurationMS = now.Sub(started).Milliseconds()
	}
	stepStatus := "completed"
	if status != "completed" {
		stepStatus = "failed"
	}
	for i := range c.payload.Steps {
		if c.payload.Steps[i].Status == "running" {
			c.payload.Steps[i].Status = stepStatus
		}
	}
}

func (c *codexChild) snapshot() model.Item {
	it := c.item
	it.Payload, _ = json.Marshal(c.payload)
	it.Status = model.ItemInProgress
	if c.closed {
		it.Status = model.ItemCompleted
		if c.payload.Status != "completed" {
			it.Status = model.ItemFailed
		}
		it.EndedAs = c.endedAs
		it.CompletedAt = time.Now().UTC()
	}
	return it
}

func (s *codexAppSession) finishChild(child *codexChild, status, endedAs string) {
	s.mu.Lock()
	if child.closed {
		s.mu.Unlock()
		return
	}
	child.endedAs = endedAs
	child.finish(status)
	child.dirty = true
	s.mu.Unlock()
	s.emitChild(child)
}

func (s *codexAppSession) reopenChild(child *codexChild) {
	s.mu.Lock()
	if !child.closed {
		s.mu.Unlock()
		return
	}
	child.closed = false
	child.endedAs = ""
	child.payload.Status = "working"
	child.payload.CompletedAt = ""
	child.payload.Background = s.activeTurnID == ""
	s.mu.Unlock()
	s.markChild(child)
}

func (s *codexAppSession) childTurn(child *codexChild, threadID string, nested bool, env rpcEnvelope) {
	var p struct {
		Turn struct {
			ID     string `json:"id"`
			Status string `json:"status"`
		} `json:"turn"`
	}
	if json.Unmarshal(env.Params, &p) != nil {
		return
	}
	if env.Method == "turn/started" {
		if nested {
			return
		}
		s.reopenChild(child)
		s.mu.Lock()
		child.turnID = p.Turn.ID
		s.mu.Unlock()
		return
	}
	status, endedAs := "completed", ""
	switch p.Turn.Status {
	case "failed":
		status = "failed"
	case "interrupted":
		status, endedAs = "stopped", "stopped"
	}
	if !nested {
		s.finishChild(child, status, endedAs)
		return
	}
	s.mu.Lock()
	changed := child.finishNested(threadID, status)
	s.mu.Unlock()
	if changed {
		s.markChild(child)
	}
}

func (c *codexChild) finishNested(threadID, status string) bool {
	idx, known := c.steps["agent:"+threadID]
	if !known || c.closed || c.payload.Steps[idx].Status != "running" {
		return false
	}
	step := &c.payload.Steps[idx]
	step.Status = "completed"
	if status != "completed" {
		step.Status = "failed"
	}
	if started, err := time.Parse(time.RFC3339, step.StartedAt); err == nil {
		step.DurationMS = time.Since(started).Milliseconds()
	}
	return true
}

func (s *codexAppSession) openChildren(match func(*codexChild) bool) []*codexChild {
	s.mu.Lock()
	defer s.mu.Unlock()
	var open []*codexChild
	seen := map[*codexChild]bool{}
	for _, child := range s.children {
		if !child.closed && !seen[child] && match(child) {
			seen[child] = true
			open = append(open, child)
		}
	}
	return open
}

func (s *codexAppSession) detachChildren() {
	for _, child := range s.openChildren(func(c *codexChild) bool { return !c.payload.Background }) {
		s.mu.Lock()
		started := child.threadID != ""
		child.payload.Background = started
		child.dirty = true
		s.mu.Unlock()
		if started {
			s.emitChild(child)
		} else {
			s.finishChild(child, "failed", "interrupted")
		}
	}
}

func (s *codexAppSession) stopTurnChildren() {
	for _, child := range s.openChildren(func(c *codexChild) bool { return !c.payload.Background }) {
		s.mu.Lock()
		threadID, turnID := child.threadID, child.turnID
		s.mu.Unlock()
		if turnID != "" {
			go func() { _ = s.interruptChild(threadID, turnID) }()
		}
		s.finishChild(child, "stopped", "stopped")
	}
}

func (s *codexAppSession) closeChildren(reason string) {
	for _, child := range s.openChildren(func(*codexChild) bool { return true }) {
		s.finishChild(child, "failed", reason)
	}
}

func (s *codexAppSession) interruptChild(threadID, turnID string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, err := s.call(ctx, "turn/interrupt", map[string]any{"threadId": threadID, "turnId": turnID})
	return err
}

func (s *codexAppSession) stopChild(child *codexChild) error {
	s.mu.Lock()
	threadID, turnID, closed := child.threadID, child.turnID, child.closed
	s.mu.Unlock()
	if closed {
		return ErrTaskUnavailable
	}
	if err := s.interruptChild(threadID, turnID); err != nil {
		if !strings.Contains(strings.ToLower(err.Error()), "no active turn") {
			return err
		}
	}
	s.finishChild(child, "stopped", "stopped")
	return nil
}
