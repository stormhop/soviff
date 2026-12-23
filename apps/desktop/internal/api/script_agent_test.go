package api

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

type scriptTurn func(ctx context.Context, cfg provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error

type scriptAgent struct {
	provider.FakeAdapter
	turn scriptTurn
}

type scriptSession struct {
	agent *scriptAgent
	cfg   provider.SessionConfig
	sink  provider.Sink
}

func (a *scriptAgent) Capabilities(modelName string) provider.Capabilities {
	caps := a.FakeAdapter.Capabilities(modelName)
	caps.Rollback = false
	return caps
}

func (a *scriptAgent) Open(_ context.Context, cfg provider.SessionConfig, sink provider.Sink) (provider.Session, error) {
	return &scriptSession{agent: a, cfg: cfg, sink: sink}, nil
}

func (s *scriptSession) SendTurn(ctx context.Context, in provider.TurnInput) error {
	return s.agent.turn(ctx, s.cfg, in, s.sink)
}
func (s *scriptSession) Interrupt() error                                { return nil }
func (s *scriptSession) RespondApproval(string, provider.Decision) error { return nil }
func (s *scriptSession) Compact() error                                  { return provider.ErrUnsupported }
func (s *scriptSession) Close() error                                    { return nil }

func installScriptAgent(t *testing.T, h *Harness, turn scriptTurn) Provider {
	t.Helper()
	h.adapters["fake"] = &scriptAgent{turn: turn}
	p := Provider{ID: "script", Name: "Script", Kind: "fake", Binary: testcli.Placeholder(), Model: "test-model"}
	if err := h.Configure(AgentRequest{Providers: []Provider{p}}); err != nil {
		t.Fatal(err)
	}
	return p
}

func scriptReply(sink provider.Sink, turnID, text string) {
	payload, _ := json.Marshal(model.MessagePayload{Text: text})
	item := model.Item{ID: provider.NewID(), TurnID: turnID, Kind: model.ItemAssistantMessage, Status: model.ItemCompleted, Payload: payload}
	sink.ItemStarted(item)
	sink.ItemCompleted(item)
}
