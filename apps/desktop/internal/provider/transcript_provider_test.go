package provider

import (
	"encoding/json"
	"path/filepath"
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

func TestClaudeStringAnswerPreservesMarkdown(t *testing.T) {
	sink := newRecordingSink()
	turn := newClaudeTurn(&claudeSession{sink: sink}, "turn")
	for _, role := range []string{"user", "assistant"} {
		if _, err := turn.handle(claudeFrame{Type: role, Message: rawJSON(map[string]string{"content": "[Readme](README.md:2)"})}); err != nil {
			t.Fatal(err)
		}
	}
	var answer model.MessagePayload
	if len(sink.completed) != 1 || json.Unmarshal(sink.completed[0].Payload, &answer) != nil || answer.Text != "[Readme](README.md:2)" {
		t.Fatalf("unexpected messages: %+v", sink.completed)
	}
}

func TestCodexGeneratedImages(t *testing.T) {
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII="
	saved, err := filepath.Abs("/tmp/Sketch [1].png")
	if err != nil {
		t.Fatal(err)
	}
	href := strings.NewReplacer(`\`, "/", " ", "%20", "[", "%5B", "]", "%5D").Replace(saved)
	for _, test := range []struct {
		path, result, wantText string
		wantImage              bool
	}{
		{saved, "", `![Sketch \[1\].png](<` + href + `>)`, false},
		{"", png, "", true},
		{"", "data:image/png;base64," + png, "", true},
		{"", "data:image/jpeg;base64," + png, "", false},
		{"", "not an image", "", false},
		{"", "", "", false},
	} {
		raw := rawJSON(map[string]string{"id": "image", "type": "imageGeneration", "savedPath": test.path, "result": test.result})
		item, ok := (&codexAppSession{}).mapCodexItemWith("turn", raw, model.ItemCompleted, func(id string) string { return id })
		if ok != (test.wantImage || test.wantText != "") {
			t.Fatalf("unexpected image: %+v", item)
		}
		if !ok {
			continue
		}
		var payload model.MessagePayload
		if item.Kind != model.ItemAssistantMessage || json.Unmarshal(item.Payload, &payload) != nil || payload.Text != test.wantText || (len(payload.Attachments) == 1) != test.wantImage {
			t.Fatalf("image item: %+v, payload: %+v", item, payload)
		}
		if test.wantImage && (payload.Attachments[0].Content != png || payload.Attachments[0].MimeType != "image/png") {
			t.Fatalf("image data: %+v", payload.Attachments)
		}
	}
}

func TestCodexMemorySourcesStaySeparateFromAnswer(t *testing.T) {
	raw := json.RawMessage(`{"id":"answer","type":"agentMessage","text":"Done","phase":"partial_answer","memoryCitation":{"entries":[{"path":"MEMORY.md","lineStart":10,"lineEnd":12,"note":"Build commands"}],"threadIds":["internal-id"]}}`)
	item, ok := (&codexAppSession{}).mapCodexItemWith("turn", raw, model.ItemCompleted, func(id string) string { return id })
	var payload model.MessagePayload
	if !ok || json.Unmarshal(item.Payload, &payload) != nil || payload.Text != "Done" || payload.Phase != "partial_answer" || len(payload.MemorySources) != 1 || strings.Contains(string(item.Payload), "internal-id") {
		t.Fatalf("unexpected answer: %s", item.Payload)
	}
	if payload.MemorySources[0] != (model.MemorySource{Location: "MEMORY.md:10-12", Note: "Build commands"}) {
		t.Fatal(payload.MemorySources)
	}
}
