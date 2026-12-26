package provider

import (
	"context"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type GoalStart struct {
	Objective string
	Resume    bool
}

type GoalSink interface {
	GoalUpdated(goal *model.ThreadGoal)
}

type GoalSession interface {
	StopGoal(ctx context.Context, clear bool) error
}

func emitGoal(sink Sink, goal *model.ThreadGoal) {
	if target, ok := sink.(GoalSink); ok {
		target.GoalUpdated(goal)
	}
}

type promptGoal struct {
	goal *model.ThreadGoal
}

func (p *promptGoal) start(sink Sink, objective string) {
	p.goal = &model.ThreadGoal{Objective: objective, Status: model.GoalActive}
	emitGoal(sink, p.goal)
}

func (p *promptGoal) clear(sink Sink) {
	p.goal = nil
	emitGoal(sink, nil)
}

func (p *promptGoal) finish(sink Sink, err error) {
	if p.goal == nil || p.goal.Status != model.GoalActive {
		return
	}
	status := model.GoalComplete
	if err != nil {
		status = model.GoalPaused
	}
	p.goal = p.goal.WithStatus(status)
	emitGoal(sink, p.goal)
}

func (p *promptGoal) claudeReport(sink Sink, text string) bool {
	text = strings.TrimSpace(text)
	if objective, ok := strings.CutPrefix(text, "Goal set: "); ok && objective != "" {
		p.start(sink, strings.TrimSpace(objective))
		return true
	}
	if strings.HasPrefix(text, "Goal cleared") || strings.HasPrefix(text, "No goal set") {
		p.clear(sink)
		return true
	}
	return false
}
