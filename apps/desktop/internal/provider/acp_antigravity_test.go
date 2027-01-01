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
		{current, "auto", "auto"},
		{current, "full-access", "default"},
		{current, "own", ""},
		{legacy, "accept-edits", "auto_edit"},
		{legacy, "full-access", "yolo"},
		{selectWith("plan"), "full-access", ""},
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

func TestACPRequestPermissionOffersAlwaysAndLocations(t *testing.T) {
	ws := t.TempDir()
	sink := newRecordingSink()
	s := &acpSession{
		cfg:         SessionConfig{ThreadID: "th-1", Workspace: ws},
		sink:        sink,
		id:          "sess-1",
		turn:        "turn-1",
		turnDone:    make(chan struct{}),
		permissions: map[string]chan string{},
	}
	done := make(chan acp.RequestPermissionResponse, 1)
	go func() {
		res, err := s.RequestPermission(context.Background(), acp.RequestPermissionRequest{
			SessionId: "sess-1",
			ToolCall: acp.ToolCallUpdate{
				Title:     acp.PatchSet("Edit file"),
				Locations: acp.PatchSet([]acp.ToolCallLocation{{Path: ws + "/notes.md"}}),
			},
			Options: []acp.PermissionOption{
				{OptionId: "once", Kind: "allow_once", Name: "Allow"},
				{OptionId: "always", Kind: "allow_always", Name: "Always allow"},
				{OptionId: "deny", Kind: "reject_once", Name: "Deny"},
			},
		})
		if err != nil {
			t.Errorf("RequestPermission error: %v", err)
		}
		done <- res
	}()
	got := <-sink.approvalCh
	if len(got.Options) != 3 || got.Options[1] != "always" {
		t.Fatalf("expected always option, got %+v", got.Options)
	}
	if len(got.Paths) != 1 || got.Paths[0] != "notes.md" {
		t.Fatalf("expected canonical workspace path, got %+v", got.Paths)
	}
	if err := s.RespondApproval(got.ID, Decision{Action: "always"}); err != nil {
		t.Fatal(err)
	}
	res := <-done
	if res.Outcome.Selected == nil || res.Outcome.Selected.OptionId != "always" {
		t.Fatalf("unexpected outcome: %+v", res.Outcome)
	}
}

func TestSignedOutAntigravityListingPreservesFamilies(t *testing.T) {
	setup := ACPSetup{NeedsLogin: true}
	ReadAntigravityModelListing(&setup, "Fetching available models...\nfamily-low\tFamily (Low)\nfamily-high\tFamily (High)\nsolo\tSolo\n")
	family := setup.ModelOptions["family"]
	if !setup.NeedsLogin || len(setup.Models) != 2 || family.Name != "Family" || strings.Join(family.Efforts, ",") != "low,high" || setup.ModelOptions["solo"].Name != "Solo" {
		t.Fatal(setup)
	}
}

func TestRemoteACPDecisionNeverPersists(t *testing.T) {
	for _, action := range []string{"allow", "deny"} {
		sink := newRecordingSink()
		s := &acpSession{cfg: SessionConfig{ThreadID: "th", Workspace: t.TempDir()}, sink: sink, id: "sess", turn: "turn", turnDone: make(chan struct{}), permissions: map[string]chan string{}}
		done := make(chan acp.RequestPermissionResponse, 1)
		go func() {
			result, err := s.RequestPermission(t.Context(), acp.RequestPermissionRequest{
				SessionId: "sess", ToolCall: acp.ToolCallUpdate{Title: acp.PatchSet("Edit")},
				Options: []acp.PermissionOption{{OptionId: "always", Kind: "allow_always", Name: "Always"}, {OptionId: "never", Kind: "reject_always", Name: "Never"}},
			})
			if err != nil {
				t.Error(err)
			}
			done <- result
		}()
		a := <-sink.approvalCh
		for _, opt := range a.StructuredOptions {
			if opt.ID == action && opt.Intent != "unavailable" {
				t.Fatal("one-time action incorrectly offered")
			}
		}
		if err := s.RespondApproval(a.ID, Decision{Action: action, Once: true}); err != nil {
			t.Fatal(err)
		}
		if res := <-done; res.Outcome.Selected != nil || res.Outcome.Cancelled == nil {
			t.Fatal("persistent option selected")
		}
	}
}
