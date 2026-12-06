package provider

import (
	"strings"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type suggestionTestSink struct {
	suggestions []string
}

func (s *suggestionTestSink) RemoteID(string)                      {}
func (s *suggestionTestSink) ItemStarted(model.Item)               {}
func (s *suggestionTestSink) ItemDelta(string, string, string)     {}
func (s *suggestionTestSink) ItemCompleted(model.Item)             {}
func (s *suggestionTestSink) ApprovalRequested(model.Approval)     {}
func (s *suggestionTestSink) ApprovalResolved(string, string)      {}
func (s *suggestionTestSink) UsageUpdated(string, model.Usage)     {}
func (s *suggestionTestSink) Error(string, string, string, string) {}
func (s *suggestionTestSink) PromptSuggestion(text string) {
	s.suggestions = append(s.suggestions, text)
}

func TestNormalizeAndEmitPromptSuggestion(t *testing.T) {
	if got := NormalizePromptSuggestion("  Run the unit tests  "); got != "Run the unit tests" {
		t.Fatalf("got %q", got)
	}
	for _, invalid := range []string{"", "   ", "NO_PREDICTION", `{"a":1}`, `[1,2]`, strings.Repeat("a", 1001)} {
		if got := NormalizePromptSuggestion(invalid); got != "" {
			t.Fatalf("expected empty for %q, got %q", invalid, got)
		}
	}
	sink := &suggestionTestSink{}
	EmitPromptSuggestion(sink, "NO_PREDICTION")
	EmitPromptSuggestion(sink, "  Add tests for delete  ")
	if len(sink.suggestions) != 1 || sink.suggestions[0] != "Add tests for delete" {
		t.Fatalf("unexpected suggestions %+v", sink.suggestions)
	}
}
