package store

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestChatMatchesVisibleText(t *testing.T) {
	s := openStreamStore(t)
	for _, item := range []model.Item{
		{ID: "answer", Kind: model.ItemAssistantMessage, Payload: json.RawMessage(`{"text":"` + strings.Repeat("a", 220) + `ЁлочкаПроект","providerName":"private-id"}`)},
		{ID: "thought", Kind: model.ItemReasoning, Payload: json.RawMessage(`{"text":"ЁлочкаПроект"}`)},
		{ID: "cmd", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"echo","output":"line\nЁлочкаПроект","exitCode":0}`)},
		{ID: "plan", Kind: model.ItemPlan, Payload: json.RawMessage(`{"steps":[{"text":"Подготовка","status":"completed"}]}`)},
	} {
		item.TurnID = "turn"
		if _, err := s.StartItem("th", item); err != nil {
			t.Fatal(err)
		}
	}
	for query, want := range map[string][]string{
		" ёлочкапроект ": {"answer", "thought", "cmd"},
		"LINE\nё":        {"cmd"},
		"подготовка":     {"plan"},
		"private-id":     nil,
		"exitCode":       nil,
		"text":           nil,
		"completed":      nil,
		"  ":             nil,
	} {
		got, err := s.ChatMatches(t.Context(), "th", query)
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("%q: got %v want %v err=%v", query, got, want, err)
		}
	}
	if _, err := s.MarkTurnsReverted("th", "turn"); err != nil {
		t.Fatal(err)
	}
	if got, err := s.ChatMatches(t.Context(), "th", "ёлочкапроект"); err != nil || len(got) != 0 {
		t.Fatalf("reverted: %v %v", got, err)
	}
}

func TestChatMatchCountsRenderedFields(t *testing.T) {
	s := openStreamStore(t)
	for _, item := range []model.Item{
		{ID: "prompt", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"Show\n\n--- Current review context ---\nFile: notes.md\nprivate review","attachments":[{"path":"/hidden/file.txt","label":"visible.txt","kind":"file"}]}`)},
		{ID: "answer", Kind: model.ItemAssistantMessage, Payload: json.RawMessage(`{"text":"**Bold** and normal. [Needle](https://example.test/hidden) needle &amp; more.\n\nNeedle"}`)},
		{ID: "reply", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"> Replying to my earlier message:\n> First\n> Second\n\nMy answer"}`)},
		{ID: "command", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"echo needle","output":"needle"}`)},
	} {
		item.TurnID = "turn"
		if _, err := s.StartItem("th", item); err != nil {
			t.Fatal(err)
		}
	}
	for q, want := range map[string][]ChatMatch{
		"needle":          {{"answer", 3}, {"command", 2}},
		"bold and normal": {{"answer", 1}},
		"& more":          {{"answer", 1}},
		"first\nsecond":   {{"reply", 1}},
		"replying to":     nil,
		"my answer":       {{"reply", 1}},
		"hidden":          nil,
		"private review":  nil,
		"notes.md":        {{"prompt", 1}},
		"visible.txt":     {{"prompt", 1}},
	} {
		got, err := s.ChatMatchCounts(t.Context(), "th", q)
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("%q: got %v want %v err=%v", q, got, want, err)
		}
	}
}
