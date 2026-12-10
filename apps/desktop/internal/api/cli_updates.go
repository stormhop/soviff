package api

import (
	"context"
	"errors"

	"github.com/stormhop/hunklo/apps/desktop/internal/cliupdate"
)

var cliUpdates = cliupdate.New(executable)

func (h *Harness) cliAgents() ([]cliupdate.Agent, error) {
	providers, err := h.Providers()
	if err != nil {
		return nil, err
	}
	agents := []cliupdate.Agent{}
	for _, p := range providers {
		kind := ""
		switch {
		case p.Kind == "codex" || p.Kind == "claude":
			kind = p.Kind
		case isAntigravity(p):
			kind = "antigravity"
		default:
			continue
		}
		resolved, _ := h.agentExecutable(p)
		if h.cliRuntime.Owns(resolved) {
			continue
		}
		agents = append(agents, cliupdate.Agent{ID: p.ID, Kind: kind, Name: p.Name, Binary: p.Binary})
	}
	return agents, nil
}

func (h *Harness) CLIUpdates(ctx context.Context) ([]cliupdate.Update, error) {
	agents, err := h.cliAgents()
	if err != nil {
		return nil, err
	}
	return cliUpdates.Check(ctx, agents), nil
}

func (h *Harness) RunCLIUpdate(ctx context.Context, id string) (bool, error) {
	agents, err := h.cliAgents()
	if err != nil {
		return false, err
	}
	for _, agent := range agents {
		if agent.ID == id {
			return true, cliUpdates.Run(ctx, agent)
		}
	}
	return false, errors.New("Unknown agent")
}
