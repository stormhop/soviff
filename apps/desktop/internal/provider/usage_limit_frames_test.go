package provider

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/orchestrator"
)

func TestClaudeUsageLimitFramesBecomeLimitError(t *testing.T) {
	for _, text := range []string{
		"You've hit your limit · resets 5pm (Europe/Moscow)",
		"Claude AI usage limit reached|1778432400",
		"5-hour limit reached ∙ resets 3am",
	} {
		t.Run(text, func(t *testing.T) {
			sink := newRecordingSink()
			turn := newClaudeTurn(&claudeSession{sink: sink}, "turn")
			content, _ := json.Marshal([]map[string]string{{"type": "text", "text": text}})
			message, _ := json.Marshal(map[string]any{"id": "msg", "model": "<synthetic>", "role": "assistant", "content": json.RawMessage(content)})
			var assistant, result claudeFrame
			_ = json.Unmarshal([]byte(`{"type":"assistant","error":"rate_limit","message":`+string(message)+`}`), &assistant)
			raw, _ := json.Marshal(map[string]any{"type": "result", "subtype": "success", "is_error": true, "result": text})
			_ = json.Unmarshal(raw, &result)
			if done, err := turn.handle(assistant); done || err != nil {
				t.Fatalf("assistant frame: %v %v", done, err)
			}
			done, err := turn.handle(result)
			if !done || err == nil {
				t.Fatalf("result frame: %v %v", done, err)
			}
			class := orchestrator.ClassifyError(err, time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC))
			if class.Code != "usage_limit" || class.ResetAt == "" {
				t.Fatalf("classified %q as %+v", err, class)
			}
			for _, item := range sink.completed {
				if strings.Contains(string(item.Payload), "limit") {
					t.Fatalf("limit text reached the transcript: %s", item.Payload)
				}
			}
		})
	}
}
