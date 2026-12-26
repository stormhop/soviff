package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const fakeGoalTurns = 3

type fakeGoal struct {
	ThreadID        string `json:"threadId"`
	Objective       string `json:"objective"`
	Status          string `json:"status"`
	TokensUsed      int    `json:"tokensUsed"`
	TimeUsedSeconds int    `json:"timeUsedSeconds"`
	turns           int
	running         bool
}

func goalFile(thread string) string {
	return filepath.Join(os.TempDir(), "soviff-fake-goal-"+filepath.Base(thread)+".json")
}

func (s *server) restoreGoal() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if data, err := os.ReadFile(goalFile(s.threadID)); err == nil {
		_ = json.Unmarshal(data, &s.goal)
	}
}

func (s *server) goalNotice() {
	s.mu.Lock()
	tid, goal := s.threadID, s.goal
	s.mu.Unlock()
	if goal.Status == "complete" {
		_ = os.Remove(goalFile(tid))
	} else if data, err := json.Marshal(goal); err == nil {
		_ = os.WriteFile(goalFile(tid), data, 0o600)
	}
	s.notify("thread/goal/updated", map[string]any{"threadId": tid, "turnId": nil, "goal": goal})
}

func (s *server) handleGoal(msg rpcMsg) bool {
	switch msg.Method {
	case "thread/settings/update":
		s.reply(msg.ID, map[string]any{})
	case "thread/goal/get":
		s.mu.Lock()
		goal := s.goal
		s.mu.Unlock()
		if goal.Objective == "" {
			s.reply(msg.ID, map[string]any{"goal": nil})
		} else {
			s.reply(msg.ID, map[string]any{"goal": goal})
		}
	case "thread/goal/clear":
		s.mu.Lock()
		running := s.goal.running
		s.goal = fakeGoal{running: running}
		tid := s.threadID
		s.mu.Unlock()
		_ = os.Remove(goalFile(tid))
		s.notify("thread/goal/cleared", map[string]any{"threadId": tid})
		s.reply(msg.ID, map[string]any{"cleared": true})
	case "thread/goal/set":
		var p struct{ Objective, Status string }
		_ = json.Unmarshal(msg.Params, &p)
		s.mu.Lock()
		if p.Objective != "" {
			s.goal.Objective, s.goal.turns = p.Objective, 0
		}
		if s.goal.Objective == "" {
			s.mu.Unlock()
			s.send(map[string]any{"id": msg.ID, "error": map[string]any{"code": -32600, "message": "This thread has no goal"}})
			return true
		}
		s.goal.ThreadID, s.goal.Status = s.threadID, p.Status
		goal := s.goal
		start := p.Status == "active" && !s.goal.running
		s.goal.running = s.goal.running || start
		s.mu.Unlock()
		s.goalNotice()
		s.reply(msg.ID, map[string]any{"goal": goal})
		if start {
			go s.pursueGoal()
		}
	default:
		return false
	}
	return true
}

func (s *server) pursueGoal() {
	for {
		s.mu.Lock()
		if s.goal.Status != "active" {
			s.goal.running = false
			s.mu.Unlock()
			return
		}
		s.goal.turns++
		step := s.goal.turns
		s.turnCount++
		index := s.turnCount
		id := fmt.Sprintf("turn-%d", index)
		s.history = append(s.history, id)
		stop := make(chan struct{})
		s.interruptCh = stop
		tid, objective := s.threadID, s.goal.Objective
		s.mu.Unlock()
		s.notify("turn/started", map[string]any{"threadId": tid, "turn": map[string]any{"id": id, "status": "inProgress"}})
		if strings.Contains(objective, "slow") {
			select {
			case <-stop:
			case <-time.After(1500 * time.Millisecond):
			}
		}
		if step == fakeGoalTurns {
			s.mu.Lock()
			if s.goal.Status == "active" {
				s.goal.Status = "complete"
			}
			s.mu.Unlock()
		}
		s.mu.Lock()
		if s.goal.Objective != "" {
			s.goal.TokensUsed += 1200
			s.goal.TimeUsedSeconds += 20
		}
		known := s.goal.Objective != ""
		s.mu.Unlock()
		if known {
			s.goalNotice()
		}
		s.runTurn(tid, id, index, fmt.Sprintf("Goal step %d of %d", step, fakeGoalTurns), "", "", "", "", "", stop)
	}
}
