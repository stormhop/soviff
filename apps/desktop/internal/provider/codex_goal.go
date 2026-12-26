package provider

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

var codexGoalWait = 15 * time.Second

const codexLastTurnSuffix = "#last"

func (s *codexAppSession) handleGoalNotification(env rpcEnvelope) bool {
	switch env.Method {
	case "thread/goal/updated":
		var p struct {
			ThreadID string            `json:"threadId"`
			Goal     *model.ThreadGoal `json:"goal"`
		}
		if json.Unmarshal(env.Params, &p) == nil && p.Goal != nil && s.ownThread(p.ThreadID) {
			s.setGoal(p.Goal)
		}
	case "thread/goal/cleared":
		var p struct {
			ThreadID string `json:"threadId"`
		}
		if json.Unmarshal(env.Params, &p) == nil && s.ownThread(p.ThreadID) {
			s.setGoal(nil)
		}
	case "turn/started":
		var p struct {
			ThreadID string `json:"threadId"`
			Turn     struct {
				ID string `json:"id"`
			} `json:"turn"`
		}
		if json.Unmarshal(env.Params, &p) == nil && p.Turn.ID != "" && s.ownThread(p.ThreadID) {
			s.goalTurnStarted(p.Turn.ID)
		}
	default:
		return false
	}
	return true
}

func (s *codexAppSession) ownThread(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return id == "" || id == s.remoteThreadID || s.remoteThreadID == "" && id == s.cfg.RemoteID
}

func (s *codexAppSession) setGoal(goal *model.ThreadGoal) {
	s.mu.Lock()
	s.goal = goal
	idle := s.goalWaiting && (goal == nil || goal.Status != model.GoalActive)
	done := s.turnDone
	if idle {
		s.stopGoalWaitLocked()
	}
	s.mu.Unlock()
	emitGoal(s.sink, goal)
	if idle && done != nil {
		select {
		case done <- nil:
		default:
		}
	}
}

func (s *codexAppSession) goalTurnStarted(id string) {
	s.mu.Lock()
	if s.turnDone == nil {
		s.strayTurnID = id
		s.mu.Unlock()
		return
	}
	if !s.goalWaiting {
		s.mu.Unlock()
		return
	}
	s.stopGoalWaitLocked()
	s.remoteTurnID = id
	local, thread := s.activeTurnID, s.remoteThreadID
	s.mu.Unlock()
	if err := s.rememberGoalTurn(local, thread, id); err != nil {
		s.mu.Lock()
		done := s.turnDone
		s.mu.Unlock()
		if done != nil {
			select {
			case done <- err:
			default:
			}
		}
	}
}

func (s *codexAppSession) rememberGoalTurn(local, thread, remote string) error {
	s.mu.Lock()
	first := s.goalTurns == 0
	s.goalTurns++
	if s.cfg.Turns == nil {
		if s.turns[local] == "" {
			s.turns[local] = remote
		}
		s.turns[local+codexLastTurnSuffix] = remote
	}
	s.mu.Unlock()
	if s.cfg.Turns == nil {
		return nil
	}
	if first {
		if err := s.cfg.Turns.SaveProviderTurn(local, thread, remote); err != nil {
			return fmt.Errorf("Save provider turn for rollback: %w", err)
		}
		return nil
	}
	return s.cfg.Turns.SaveProviderTurn(local, thread+codexLastTurnSuffix, remote)
}

func (s *codexAppSession) stopGoalWaitLocked() {
	s.goalWaiting = false
	if s.goalTimer != nil {
		s.goalTimer.Stop()
		s.goalTimer = nil
	}
}

func (s *codexAppSession) waitForGoalTurnLocked(late error) {
	s.stopGoalWaitLocked()
	s.goalWaiting = true
	s.remoteTurnID = ""
	done := s.turnDone
	var timer *time.Timer
	timer = time.AfterFunc(codexGoalWait, func() {
		s.mu.Lock()
		waiting := s.goalWaiting && s.goalTimer == timer
		if waiting {
			s.stopGoalWaitLocked()
		}
		s.mu.Unlock()
		if waiting && done != nil {
			select {
			case done <- late:
			default:
			}
		}
	})
	s.goalTimer = timer
}

func (s *codexAppSession) continueGoal(status string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !strings.EqualFold(status, "completed") || s.turnDone == nil || s.goal == nil || s.goal.Status != model.GoalActive {
		return false
	}
	s.turnErrors = nil
	s.waitForGoalTurnLocked(nil)
	return true
}

func (s *codexAppSession) startGoal(ctx context.Context, thread string, goal GoalStart, settings map[string]any) error {
	settings["threadId"] = thread
	delete(settings, "input")
	if _, err := s.call(ctx, "thread/settings/update", settings); err != nil {
		return err
	}
	s.mu.Lock()
	stray := s.strayTurnID
	s.strayTurnID = ""
	s.waitForGoalTurnLocked(errors.New("Codex did not start working on the goal"))
	s.mu.Unlock()
	params := map[string]any{"threadId": thread, "origin": "user", "status": model.GoalActive}
	if !goal.Resume {
		params["objective"] = goal.Objective
	}
	if stray != "" {
		s.goalTurnStarted(stray)
	}
	if _, err := s.call(ctx, "thread/goal/set", params); err != nil {
		s.mu.Lock()
		s.stopGoalWaitLocked()
		s.mu.Unlock()
		return err
	}
	return nil
}

func (s *codexAppSession) StopGoal(ctx context.Context, clear bool) error {
	s.mu.Lock()
	thread, stray, closed := s.remoteThreadID, s.strayTurnID, s.closed
	s.strayTurnID = ""
	s.mu.Unlock()
	if closed || thread == "" {
		return errors.New("Codex thread is not active")
	}
	params := map[string]any{"threadId": thread, "origin": "user"}
	method := "thread/goal/clear"
	if !clear {
		method = "thread/goal/set"
		params["status"] = model.GoalPaused
	}
	if _, err := s.call(ctx, method, params); err != nil {
		return err
	}
	if clear {
		s.setGoal(nil)
	}
	if stray != "" {
		_, _ = s.call(ctx, "turn/interrupt", map[string]any{"threadId": thread, "turnId": stray})
	}
	return nil
}
