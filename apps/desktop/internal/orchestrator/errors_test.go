package orchestrator

import (
	"errors"
	"testing"
	"time"
)

func TestClassifyErrorUsageLimits(t *testing.T) {
	now := time.Date(2026, 5, 10, 14, 0, 0, 0, time.UTC)

	tests := []struct {
		name       string
		err        string
		wantCode   string
		wantKind   string
		wantWindow string
		wantReset  bool
	}{
		{
			name:       "claude epoch reset",
			err:        "Claude AI usage limit reached|1778432400",
			wantCode:   "usage_limit",
			wantKind:   "usageLimitReached",
			wantWindow: "session",
			wantReset:  true,
		},
		{
			name:       "claude clock timezone",
			err:        "You've hit your weekly limit. Resets May 12, 3:30pm (UTC)",
			wantCode:   "usage_limit",
			wantKind:   "usageLimitReached",
			wantWindow: "weekly",
			wantReset:  true,
		},
		{
			name:       "http 429 status",
			err:        "HTTP 429 Too Many Requests: retry after 90s",
			wantCode:   "usage_limit",
			wantKind:   "usageLimitReached",
			wantWindow: "session",
			wantReset:  true,
		},
		{
			name:       "credits depleted",
			err:        "credits_depleted: your credit balance is too low",
			wantCode:   "usage_limit",
			wantKind:   "usageLimitReached",
			wantWindow: "credits",
			wantReset:  false,
		},
		{
			name:      "bare 429 in file path is not usage limit",
			err:       "failed reading line 429 of schema.sql",
			wantCode:  "provider_error",
			wantKind:  "providerResponseFailed",
			wantReset: false,
		},
		{
			name:      "bare 502 in port is not transient",
			err:       "cannot open fixture 502.json",
			wantCode:  "provider_error",
			wantKind:  "providerResponseFailed",
			wantReset: false,
		},
		{
			name:      "http 502 bad gateway is transient",
			err:       "HTTP 502 Bad Gateway from upstream",
			wantCode:  "transient",
			wantKind:  "providerUnavailable",
			wantReset: false,
		},
		{
			name:      "auth required",
			err:       "Not signed in: please sign in first",
			wantCode:  "auth_required",
			wantKind:  "notSignedIn",
			wantReset: false,
		},
		{
			name:      "context full",
			err:       "context_length_exceeded: prompt is too long",
			wantCode:  "context_full",
			wantKind:  "contextFull",
			wantReset: false,
		},
		{
			name:      "cli missing",
			err:       "codex executable file not found in PATH",
			wantCode:  "cli_missing",
			wantKind:  "cliMissing",
			wantReset: false,
		},
		{
			name:      "model unavailable",
			err:       "model not found: claude-unknown",
			wantCode:  "model_unavailable",
			wantKind:  "modelUnavailable",
			wantReset: false,
		},
		{
			name:      "model unsupported for account",
			err:       "The 'gpt-6.2-astra' model is not supported when using Codex with a ChatGPT account.",
			wantCode:  "model_unavailable",
			wantKind:  "modelUnavailable",
			wantReset: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := ClassifyError(errors.New(tc.err), now)
			if got.Code != tc.wantCode {
				t.Fatalf("code = %q, want %q (full: %+v)", got.Code, tc.wantCode, got)
			}
			if got.FailureKind != tc.wantKind {
				t.Fatalf("failureKind = %q, want %q", got.FailureKind, tc.wantKind)
			}
			if tc.wantWindow != "" && got.Window != tc.wantWindow {
				t.Fatalf("window = %q, want %q", got.Window, tc.wantWindow)
			}
			if tc.wantReset && got.ResetAt == "" {
				t.Fatalf("expected non-empty ResetAt for %q", tc.err)
			}
			if !tc.wantReset && got.ResetAt != "" {
				t.Fatalf("expected empty ResetAt, got %q", got.ResetAt)
			}
		})
	}
}

func TestExtractResetAtCapsAt31Days(t *testing.T) {
	now := time.Date(2026, 5, 10, 14, 0, 0, 0, time.UTC)
	far := now.Add(60 * 24 * time.Hour).Format(time.RFC3339)
	got := ClassifyError(errors.New("usage limit reached, resets at "+far), now)
	if got.ResetAt != "" {
		t.Fatalf("expected far-future reset to be rejected, got %q", got.ResetAt)
	}
}

func TestClassifyErrorAntigravityQuota(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 55, 0, 0, time.UTC)
	got := ClassifyError(errors.New("Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h57m22s."), now)
	if got.Code != "usage_limit" {
		t.Fatalf("code = %q, want usage_limit", got.Code)
	}
	if want := now.Add(2*time.Hour + 57*time.Minute + 22*time.Second).Format(time.RFC3339); got.ResetAt != want {
		t.Fatalf("resetAt = %q, want %q", got.ResetAt, want)
	}
}

func TestClassifyErrorCodexTryAgainAt(t *testing.T) {
	now := time.Date(2026, 12, 6, 10, 0, 0, 0, time.Local)
	for msg, want := range map[string]time.Time{
		"usage limit: You've hit your usage limit. Upgrade to Pro or try again at 3:05 PM.":               time.Date(2026, 12, 6, 15, 5, 0, 0, time.Local),
		"usage limit: You've hit your usage limit. Visit settings or try again at Dec 9th, 2026 9:30 AM.": time.Date(2026, 12, 9, 9, 30, 0, 0, time.Local),
		"5-hour limit reached ∙ resets 3am":                                                               time.Date(2026, 12, 7, 3, 0, 0, 0, time.Local),
	} {
		got := ClassifyError(errors.New(msg), now)
		if got.Code != "usage_limit" || got.ResetAt != want.UTC().Format(time.RFC3339) {
			t.Errorf("%q: %+v, want reset %s", msg, got, want.UTC().Format(time.RFC3339))
		}
	}
}
