package provider

import (
	"context"
	"errors"
)

type FakeAdapter struct{}

func NewFakeAdapter() *FakeAdapter {
	return &FakeAdapter{}
}

func (a *FakeAdapter) ID() string {
	return "fake"
}

func (a *FakeAdapter) Capabilities(modelName string) Capabilities {
	return Capabilities{
		Modes:         []string{"ask", "accept-edits", "auto", "full-access", "own"},
		Effort:        []string{"low", "medium", "high"},
		Approvals:     true,
		Interrupt:     true,
		Resume:        true,
		StreamText:    true,
		Usage:         true,
		ContextWindow: true,
		Cost:          false,
		Plan:          true,
		Compact:       true,
		Images:        true,
		Rollback:      true,
		Goal:          true,
	}
}

func (a *FakeAdapter) Open(ctx context.Context, cfg SessionConfig, sink Sink) (Session, error) {
	args := []string{"app-server"}
	if cfg.Scenario != "" {
		args = append(args, "--scenario", cfg.Scenario)
	}
	sess, err := openCodexAppServer(ctx, cfg, sink, args)
	if err != nil {
		if errors.Is(err, errAppServerFallback) {
			return nil, errors.New("Fake agent failed to initialize JSON-RPC app-server")
		}
		return nil, err
	}
	return sess, nil
}
