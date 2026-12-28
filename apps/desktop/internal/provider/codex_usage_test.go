package provider

import (
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type usageSink struct {
	goalSink
	usage model.Usage
}

func (s *usageSink) UsageUpdated(_ string, u model.Usage) { s.usage = u }

func TestCodexLongRequestsAreCountedPerTurn(t *testing.T) {
	sink := &usageSink{}
	s := &codexAppSession{sink: sink, activeTurnID: "one"}
	send := func(total, input, cached, output int) {
		s.handleNotification(codexNote("thread/tokenUsage/updated", map[string]any{"tokenUsage": map[string]any{
			"total": map[string]any{"totalTokens": total, "inputTokens": total},
			"last":  map[string]any{"inputTokens": input, "cachedInputTokens": cached, "outputTokens": output},
		}}))
	}
	send(100000, 100000, 0, 10)
	send(400000, 300000, 200000, 20)
	send(400000, 300000, 200000, 20)
	if u := sink.usage; u.LongInput != 300000 || u.LongCached != 200000 || u.LongOutput != 20 {
		t.Fatalf("%+v", u)
	}
	s.activeTurnID = "two"
	send(410000, 10000, 0, 5)
	if u := sink.usage; u.LongInput != 0 || u.InputTokens != 410000 {
		t.Fatalf("%+v", u)
	}
}
