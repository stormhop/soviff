package api

import (
	"context"
	"errors"
	"fmt"
	"github.com/stormhop/hunklo/apps/desktop/internal/store"
	"slices"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/automations"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func (h *Harness) automationTarget(a automations.Automation) (string, error) {
	p, err := h.db.Project(a.ProjectID)
	if err != nil {
		return "", err
	}
	if p.HiddenAt != nil {
		return "", errors.New("Project is unavailable")
	}
	if a.WorkspaceMode == "new-worktree" {
		if p.Kind != "git" {
			return "", errors.New("Choose a Git project for a new worktree")
		}
		return p.Path, nil
	}
	w, err := h.availableWorkspace(a.WorkspaceID)
	if err != nil {
		return "", err
	}
	if w.ProjectID != p.ID {
		return "", errors.New("Workspace belongs to another project")
	}
	return w.Path, nil
}
func (h *Harness) automationRoute(action string, r Request) (any, error) {
	if h == nil || h.automations == nil {
		return nil, errors.New("Automation store unavailable")
	}
	switch action {
	case "list":
		return h.automations.List()
	case "get":
		return h.automations.Get(r.ID)
	case "runs":
		return h.automations.Runs(r.ID)
	case "create", "update":
		if _, err := h.automationTarget(r.Automation); err != nil {
			return nil, err
		}
		providers, err := h.Providers()
		if err != nil {
			return nil, err
		}
		i := slices.IndexFunc(providers, func(p Provider) bool { return p.ID == r.Automation.Agent && p.Ready })
		if i < 0 {
			return nil, errors.New("Choose an available agent")
		}
		if modes := providers[i].Capabilities.Modes; len(modes) > 0 && !slices.Contains(modes, r.Automation.PermissionMode) {
			return nil, errors.New("Agent does not support this permission mode")
		}
	}
	return h.automations.Action(action, r.ID, r.Automation)
}
func (h *Harness) launchAutomation(ctx context.Context, a automations.Automation, r *automations.AutomationRun, save func() error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if _, err := h.automationTarget(a); err != nil {
		return err
	}
	tick := time.NewTicker(250 * time.Millisecond)
	defer tick.Stop()
	if a.WorkspaceMode == "new-worktree" {
		req := Request{ProjectID: a.ProjectID, Name: a.Name + "-" + r.ScheduledAt.Local().Format("2006-01-02"), RunSetup: "default"}
		req.Source.Kind = "automation"
		req.Agent = AgentRequest{Provider: a.Agent, Model: a.Model, PermissionMode: a.PermissionMode}
		result, err := h.creationRoute("workspace/create", req)
		if err != nil {
			return err
		}
		w := result.(model.Workspace)
		r.WorkspaceID = w.ID
		if err = save(); err != nil {
			return err
		}
		for w.SetupState != "ready" {
			if w.SetupState == "failed" {
				return errors.New(w.SetupError)
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-tick.C:
			}
			w, err = h.db.Workspace(w.ID)
			if err != nil {
				return err
			}
		}
		r.ThreadID = w.StartupThreadID
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	w, err := h.availableWorkspace(r.WorkspaceID)
	if err != nil {
		return err
	}
	p, err := h.db.Project(w.ProjectID)
	if err != nil {
		return err
	}
	settings := TurnSettings{Mode: a.PermissionMode}
	if a.SessionMode == "reuse" {
		id, err := h.automations.PreviousChat(a)
		if err != nil {
			return err
		}
		if id != "" {
			snap, e := h.db.GetThread(id)
			if e == nil && !snap.Thread.Archived && snap.Thread.WorkspaceID == w.ID && snap.Thread.Provider == a.Agent {
				r.ThreadID = id
			} else if e != nil && !errors.Is(e, store.ErrNotFound) {
				return e
			}
		}
	}
	if r.ThreadID == "" {
		t, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: w.ID, Title: a.Name, Provider: a.Agent, Model: a.Model, Settings: settings})
		if err != nil {
			return err
		}
		r.ThreadID = t.ID
	}
	if err := save(); err != nil {
		return err
	}
	req := ThreadSendRequest{ID: r.ThreadID, Repo: p.Path, Provider: a.Agent, Prompt: a.Prompt, Settings: settings}
	if a.Model != "" {
		req.Model = &a.Model
	}
	snap, err := h.sendIdleThread(req, "", true)
	if err != nil {
		return err
	}
	if len(snap.Turns) == 0 {
		return errors.New("Automation did not start a turn")
	}
	turn := snap.Turns[len(snap.Turns)-1].ID
	for {
		status, usage, err := h.db.AutomationTurn(turn)
		if err != nil {
			return err
		}
		if status != "running" {
			r.CostUSD = usage.CostUSD
			r.CostKnown = usage.CostKnown || usage.CostUSD > 0
			switch status {
			case "completed":
				return nil
			case "stopped", "interrupted":
				return context.Canceled
			default:
				return fmt.Errorf("Agent turn %s", status)
			}
		}
		select {
		case <-ctx.Done():
			h.mu.Lock()
			status, _, err = h.db.AutomationTurn(turn)
			if cancel := h.active[r.ThreadID]; err == nil && status == "running" && cancel != nil {
				cancel()
			}
			h.mu.Unlock()
			for err == nil && status == "running" {
				select {
				case <-h.ctx.Done():
					return ctx.Err()
				case <-tick.C:
				}
				status, _, err = h.db.AutomationTurn(turn)
			}
			return ctx.Err()
		case <-tick.C:
		}
	}
}
