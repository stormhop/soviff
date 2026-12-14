package provider

import (
	"encoding/json"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestClaudePlanKeepsLastSuccessfulUpdateWhenNextFails(t *testing.T) {
	sink := newRecordingSink()
	turn := newClaudeTurn(&claudeSession{sink: sink}, "turn")
	turn.startTool(claudeBlock{ID: "first", Name: "TodoWrite", Input: map[string]any{"todos": []any{map[string]any{"content": "Keep", "status": "completed"}}}})
	turn.message(claudeMessage{Content: json.RawMessage(`[{"type":"tool_result","tool_use_id":"first","content":"Saved"}]`)})
	turn.startTool(claudeBlock{ID: "second", Name: "TodoWrite", Input: map[string]any{"todos": []any{map[string]any{"content": "Uncommitted", "status": "completed"}}}})
	if len(sink.started) != 1 {
		t.Fatalf("pending update was published as a second plan: %d started items", len(sink.started))
	}
	turn.message(claudeMessage{Content: json.RawMessage(`[{"type":"tool_result","tool_use_id":"second","is_error":true,"content":"Plan update rejected"}]`)})
	if len(sink.completed) != 2 || sink.completed[0].ID == sink.completed[1].ID || sink.completed[0].Status != model.ItemCompleted || sink.completed[1].Status != model.ItemFailed {
		t.Fatalf("unexpected plan updates: %+v", sink.completed)
	}
	var previous, failure model.PlanPayload
	_ = json.Unmarshal(sink.completed[0].Payload, &previous)
	_ = json.Unmarshal(sink.completed[1].Payload, &failure)
	if previous.Steps[0].Text != "Keep" || failure.Error != "Plan update rejected" {
		t.Fatalf("previous=%+v failure=%+v", previous, failure)
	}
}

func TestTruncateTextKeepsUTF8Boundaries(t *testing.T) {
	text := "a" + strings.Repeat("ж", 16001)
	got := TruncateText(text)
	if !utf8.ValidString(got) || !strings.HasSuffix(got, "\n[truncated]") || len(strings.TrimSuffix(got, "\n[truncated]")) != 15999 {
		t.Fatalf("truncated text has invalid boundary: %q", got[len(got)-24:])
	}
}

func TestCodexAssistantMessagePreservesFullText(t *testing.T) {
	text := "a" + strings.Repeat("ж", 9000) + "END_MARKER"
	raw, err := json.Marshal(map[string]string{"id": "answer", "type": "agentMessage", "text": text})
	if err != nil {
		t.Fatal(err)
	}
	item, ok := (&codexAppSession{}).mapCodexItemWith("turn", raw, model.ItemCompleted, func(id string) string { return id })
	if !ok {
		t.Fatal("assistant message was ignored")
	}
	var payload model.MessagePayload
	if err := json.Unmarshal(item.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Text != text {
		t.Fatalf("assistant text length %d, want %d", len(payload.Text), len(text))
	}
}

func TestClaudeAssistantPayloadPreservesFullText(t *testing.T) {
	text := "a" + strings.Repeat("ж", 9000) + "END_MARKER"
	turn := newClaudeTurn(&claudeSession{cfg: SessionConfig{ProviderName: "Claude Code"}}, "turn")
	payload := turn.textPayload(model.ItemAssistantMessage, text, 0).(model.MessagePayload)
	if payload.Text != text {
		t.Fatalf("assistant text length %d, want %d", len(payload.Text), len(text))
	}
}

func TestClaudePlansPublishOnlyConfirmedSteps(t *testing.T) {
	sink := newRecordingSink()
	turn := newClaudeTurn(&claudeSession{sink: sink}, "turn")
	for _, id := range []string{"first", "second", "pending"} {
		turn.startTool(claudeBlock{ID: id, Name: "TodoWrite", Input: map[string]any{"todos": []any{map[string]any{"content": id, "status": "completed"}}}})
		if id == "pending" {
			break
		}
		turn.message(claudeMessage{Content: rawJSON([]map[string]any{{"type": "tool_result", "tool_use_id": id, "content": "Saved"}})})
	}
	turn.finishOpenItems()
	if len(sink.started) != 1 || len(sink.completed) != 2 || sink.completed[0].ID != sink.completed[1].ID {
		t.Fatalf("plan items: %+v", sink.completed)
	}
	var plan model.PlanPayload
	if err := json.Unmarshal(sink.completed[1].Payload, &plan); err != nil || len(plan.Steps) != 1 || plan.Steps[0].Text != "second" {
		t.Fatalf("plan=%+v err=%v", plan, err)
	}
}

func TestClaudeEditFailureIncludesReason(t *testing.T) {
	sink := newRecordingSink()
	turn := newClaudeTurn(&claudeSession{sink: sink}, "turn")
	turn.startTool(claudeBlock{ID: "edit", Name: "Edit", Input: map[string]any{"file_path": "notes.md", "old_string": "a", "new_string": "b"}})
	turn.message(claudeMessage{Content: json.RawMessage(`[{"type":"tool_result","tool_use_id":"edit","is_error":true,"content":"Source file has changed"}]`)})
	if len(sink.completed) != 1 || sink.completed[0].Status != model.ItemFailed {
		t.Fatalf("edit items: %+v", sink.completed)
	}
	var change model.FileChangePayload
	if err := json.Unmarshal(sink.completed[0].Payload, &change); err != nil || change.Error != "Source file has changed" || len(change.Changes) != 1 || change.Changes[0].Path != "notes.md" {
		t.Fatalf("edit=%+v err=%v", change, err)
	}
}
