package provider

import (
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type agentUsageSink struct {
	*recordingSink
	updates []model.AgentUsage
}

func (s *agentUsageSink) AgentUsageUpdated(u model.AgentUsage) { s.updates = append(s.updates, u) }

func TestCodexSubagentUsageKeepsModelAndTurns(t *testing.T) {
	sink := &agentUsageSink{recordingSink: newRecordingSink()}
	s := &codexAppSession{sink: sink, itemIDs: map[string]string{}, startedItems: map[string]bool{}, approvals: map[string]pendingApproval{}, remoteThreadID: "parent", activeTurnID: "turn-1"}
	spent := func(thread, turn string, total, input, cached, output int) {
		s.handleNotification(codexNote("thread/tokenUsage/updated", map[string]any{"threadId": thread, "turnId": turn, "tokenUsage": map[string]any{
			"total": map[string]any{"totalTokens": total},
			"last":  map[string]any{"inputTokens": input, "cachedInputTokens": cached, "outputTokens": output},
		}}))
	}
	started := func(thread, agent, name string) {
		s.handleNotification(codexNote("item/started", map[string]any{"threadId": thread, "item": map[string]any{"id": "call-" + agent, "type": "subAgentActivity", "kind": "started", "agentThreadId": agent, "agentPath": "/root/" + agent, "model": name}}))
	}
	spent("child", "a", 110, 100, 40, 10)
	started("parent", "child", "gpt-6-luna")
	spent("child", "a", 110, 100, 40, 10)
	spent("child", "a", 300330, 300000, 200000, 220)
	spent("child", "b", 300385, 50, 0, 5)
	started("child", "nested", "gpt-6.2-sol")
	spent("nested", "c", 8, 7, 0, 1)
	want := []model.AgentUsage{
		{AgentID: "child", TurnID: "a", Model: "gpt-6-luna", Usage: model.Usage{InputTokens: 100, CachedTokens: 40, OutputTokens: 10}},
		{AgentID: "child", TurnID: "a", Model: "gpt-6-luna", Usage: model.Usage{InputTokens: 300100, CachedTokens: 200040, OutputTokens: 230, LongInput: 300000, LongCached: 200000, LongOutput: 220}},
		{AgentID: "child", TurnID: "b", Model: "gpt-6-luna", Usage: model.Usage{InputTokens: 50, OutputTokens: 5}},
		{AgentID: "nested", TurnID: "c", Model: "gpt-6.2-sol", Usage: model.Usage{InputTokens: 7, OutputTokens: 1}},
	}
	if len(sink.updates) != len(want) {
		t.Fatalf("%+v", sink.updates)
	}
	for i, got := range sink.updates {
		if got.At.IsZero() {
			t.Fatal("missing time")
		}
		got.At = want[i].At
		if got != want[i] {
			t.Errorf("%d: %+v", i, got)
		}
	}
}
