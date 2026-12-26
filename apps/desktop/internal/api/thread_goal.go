package api

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

var errGoalUnchanged = errors.New("goal is unchanged")

func checkGoalCommand(action string, existing *ThreadSnapshot, providerID string, team bool, attachments []model.Attachment) error {
	if team {
		return errors.New("Goals are not available in team chats")
	}
	if slices.ContainsFunc(attachments, func(a model.Attachment) bool { return a.Kind == "image" }) {
		return errors.New("Remove the images before setting a goal")
	}
	if action == orchestrator.GoalSet {
		return nil
	}
	if existing == nil || existing.Thread.Goal == nil || existing.Thread.Provider != providerID {
		return errors.New("This chat has no goal")
	}
	if action == orchestrator.GoalResume && existing.Thread.Goal.Status == model.GoalComplete {
		return errors.New("The goal is already complete")
	}
	return nil
}

func goalTitle(prompt string) string {
	if action, objective, ok := orchestrator.ParseGoal(prompt); ok && action == orchestrator.GoalSet && objective != "" {
		return objective
	}
	return prompt
}

func goalStart(p Provider, thread model.Thread, prompt string) (*provider.GoalStart, string) {
	action, objective, ok := orchestrator.ParseGoal(prompt)
	native := p.Kind == "codex" || p.Kind == "fake"
	if !ok || thread.Team != nil || !native && p.Kind != "claude" && !isAntigravity(p) || action != orchestrator.GoalSet && action != orchestrator.GoalResume {
		return nil, prompt
	}
	start := &provider.GoalStart{Objective: objective, Resume: action == orchestrator.GoalResume}
	if start.Resume && thread.Goal != nil {
		start.Objective = thread.Goal.Objective
	}
	if native {
		return start, prompt
	}
	return start, "/goal " + start.Objective
}

func (h *Harness) saveGoal(threadID string, goal *model.ThreadGoal) error {
	if h.db == nil {
		return nil
	}
	_, _, err := h.db.UpdateThread(threadID, func(t *model.Thread) error {
		if goal == nil && t.Goal == nil || goal != nil && t.Goal != nil && *goal == *t.Goal {
			return errGoalUnchanged
		}
		if goal != nil && t.Goal == nil && goal.Status == model.GoalComplete {
			return errGoalUnchanged
		}
		t.Goal = goal
		return nil
	})
	if errors.Is(err, errGoalUnchanged) {
		return nil
	}
	return err
}

func (h *Harness) dropFinishedGoal(thread model.Thread) {
	if thread.Goal != nil && thread.Goal.Status == model.GoalComplete {
		_ = h.saveGoal(thread.ID, nil)
	}
}

func (s *threadSink) GoalUpdated(goal *model.ThreadGoal) {
	if goal != nil {
		value := *goal
		value.Objective = strings.TrimSpace(value.Objective)
		goal = &value
	}
	_ = s.h.saveGoal(s.threadID, goal)
}

func (h *Harness) ChangeGoal(threadID, action string) error {
	if h.db == nil {
		return errors.New("Thread store is unavailable")
	}
	snap, err := h.db.GetThreadState(threadID)
	if err != nil {
		return err
	}
	thread := snap.Thread
	if thread.Goal == nil {
		return errors.New("This chat has no goal")
	}
	h.mu.Lock()
	running := h.active[threadID] != nil
	entry, found := h.findProviderLocked(thread.Provider)
	adapter := h.adapters[entry.Kind]
	h.mu.Unlock()
	if action == orchestrator.GoalPause {
		if !running {
			return errors.New("Thread is not running")
		}
		return h.InterruptThread(threadID)
	}
	if action != orchestrator.GoalClear {
		return errors.New("Unknown goal action")
	}
	if thread.Goal.Status == model.GoalComplete || !found || thread.RemoteID == "" {
		return h.saveGoal(threadID, nil)
	}
	if entry.Kind != "codex" && entry.Kind != "fake" {
		if running {
			return errors.New("Stop the chat before clearing the goal")
		}
		if entry.Kind == "claude" {
			_, err := h.SendThread(ThreadSendRequest{ID: threadID, Repo: thread.Repo, Provider: entry.ID, Settings: thread.Settings, Prompt: "/goal clear"})
			return err
		}
		return h.saveGoal(threadID, nil)
	}
	ctx, cancel := context.WithTimeout(h.ctx, 30*time.Second)
	defer cancel()
	session := h.pool.Get(threadID)
	if session == nil {
		cfg, err := h.sessionConfigFor(thread, entry)
		if err != nil {
			return err
		}
		session, err = h.pool.Acquire(ctx, threadID, adapter, cfg, h.sinkFor(threadID))
		if err != nil {
			return err
		}
		defer h.pool.Release(threadID, false)
	}
	goals, ok := session.(provider.GoalSession)
	if !ok {
		return errors.New("This provider does not support /goal")
	}
	if err := goals.StopGoal(ctx, true); err != nil {
		return err
	}
	return h.saveGoal(threadID, nil)
}
