package provider

import (
	"context"
	"strings"
	"testing"

	acp "github.com/coder/acp-go-sdk"
)

func TestAntigravityModeUsesAdvertisedValues(t *testing.T) {
	selectWith := func(values ...string) *acp.SessionConfigOptionSelect {
		options := make(acp.SessionConfigSelectOptionsUngrouped, len(values))
		for i, value := range values {
			options[i] = acp.SessionConfigSelectOption{Value: acp.SessionConfigValueId(value), Name: value}
		}
		return &acp.SessionConfigOptionSelect{Id: "mode", Options: acp.SessionConfigSelectOptions{Ungrouped: &options}}
	}
	current := selectWith("default", "accept-edits", "auto", "plan")
	legacy := selectWith("default", "auto_edit", "yolo")
	for _, tc := range []struct {
		sel        *acp.SessionConfigOptionSelect
		mode, want string
	}{
		{current, "ask", "default"},
		{current, "accept-edits", "accept-edits"},
		{current, "full-access", "auto"},
		{current, "own", ""},
		{legacy, "accept-edits", "auto_edit"},
		{legacy, "full-access", "yolo"},
		{selectWith("default"), "full-access", ""},
	} {
		if got := antigravityMode(tc.sel, tc.mode); got != tc.want {
			t.Errorf("antigravityMode(%q) = %q, want %q", tc.mode, got, tc.want)
		}
	}
}

func TestACPQuotaNoticeBecomesUsageLimit(t *testing.T) {
	for _, tc := range []struct {
		name    string
		chunks  []string
		message string
		limit   string
	}{
		{"quota", []string{"\n", "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h45m28s.\n"}, "", "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h45m28s."},
		{"other warning", []string{"\n⚠ Tool output was truncated.\n"}, "\n⚠ Tool output was truncated.\n", ""},
		{"answer", []string{"Hel", "lo"}, "Hello", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sink := newRecordingSink()
			s := &acpSession{id: "s", turn: "t", sink: sink, cfg: SessionConfig{ProviderName: "Antigravity"}}
			for _, chunk := range tc.chunks {
				if err := s.SessionUpdate(context.Background(), acp.SessionNotification{SessionId: "s", Update: acp.UpdateAgentMessageText(chunk)}); err != nil {
					t.Fatal(err)
				}
			}
			s.finishText()
			if s.limitNotice != tc.limit {
				t.Fatalf("limitNotice = %q, want %q", s.limitNotice, tc.limit)
			}
			if tc.message == "" {
				if len(sink.started) != 0 || len(sink.completed) != 0 {
					t.Fatalf("quota notice reached the transcript: %+v", sink.completed)
				}
				return
			}
			if len(sink.started) != 1 || len(sink.completed) != 1 || strings.Join(sink.deltas, "") != tc.message {
				t.Fatalf("started=%d completed=%d deltas=%q", len(sink.started), len(sink.completed), sink.deltas)
			}
		})
	}
}
