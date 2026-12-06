package usage

import (
	"os"
	"testing"
)

func TestRecordedLimits(t *testing.T) {
	for _, name := range []string{"codex/rate-limits-example", "codex/rate-limits-unauthenticated", "claude/rate-limit-example"} {
		data, err := os.ReadFile("../provider/testdata/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		w := ParseCodex(data)
		switch name {
		case "claude/rate-limit-example":
			w = ParseClaude(data)
		case "codex/rate-limits-unauthenticated":
			if len(w) != 0 {
				t.Fatal(w)
			}
			continue
		default:
			if len(w) != 2 || w[1].Minutes != 10080 {
				t.Fatal(w)
			}
		}
		if len(w) == 0 || w[0].Used != 84 || w[0].Reset != 1812345600 {
			t.Fatal(w)
		}
	}
}
func TestIndependentWindowsAndAccounts(t *testing.T) {
	var c Cache
	c.MergeClaude("claude:A", Window{Used: 100, Minutes: 300, Reset: 125})
	c.MergeClaude("claude:A", Window{Used: 100, Minutes: 10080, Reset: 890})
	c.MergeClaude("claude:A", Window{Used: 2, Minutes: 300})
	if len(c.Get("claude:A")) != 2 || c.Reset("claude:A") != 890 || c.Reset("claude:B") != 0 {
		t.Fatal(c.Get("claude:A"))
	}
}

func TestAntigravityQuotaGroups(t *testing.T) {
	groups := `{"groups":[{"name":"Gemini models","buckets":[{"name":"Weekly","window":"weekly","remaining_fraction":0.76,"reset_time":"2030-01-01T00:00:00Z"},{"disabled":true,"remaining_fraction":0},{"name":"Session","window":"5h","remaining_fraction":0}]}]}`
	for _, payload := range []string{groups, `{"status":"SUCCESS","command":{"name":"usage","data":` + groups + `}}`} {
		got, err := ParseAntigravity([]byte(payload))
		if err != nil || len(got) != 2 || got[0] != (Window{Label: "Gemini models · Weekly", Group: "Gemini models", WindowName: "Weekly", Used: 24, Minutes: 10080, Reset: 1893456000}) || got[1].Used != 100 || got[1].Minutes != 300 {
			t.Fatalf("windows = %+v, error = %v", got, err)
		}
	}
	if _, err := ParseAntigravity([]byte(`{"status":"ERROR"}`)); err == nil {
		t.Fatal("expected invalid usage response to fail")
	}
}

func TestParseClaudeOAuth(t *testing.T) {
	t.Run("handles limits array and extra fields without unmarshal error", func(t *testing.T) {
		payload := `{
			"five_hour": {"utilization": 42.5, "resets_at": "2030-01-01T05:00:00Z"},
			"seven_day": {"used_percentage": 68, "resets_at": 1893542400000},
			"limits": [
				{"kind": "weekly_scoped", "percent": 15, "resets_at": "2030-01-03T00:00:00Z", "scope": {"model": {"display_name": "Sonnet"}}},
				{"kind": "weekly_scoped", "percent": 37, "resets_at": "2030-01-04T00:00:00Z", "scope": {"model": {"display_name": " Fable "}}}
			],
			"extra_usage": {"is_enabled": true, "monthly_limit": 10000, "used_credits": 2500, "decimal_places": 2},
			"iguana_necktie": null,
			"some_list": [1, 2, 3]
		}`
		got, err := ParseClaudeOAuth([]byte(payload), "team")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 3 {
			t.Fatalf("expected 3 windows (session, weekly, fable), got %+v", got)
		}
		if got[0] != (Window{Plan: "team", Used: 42.5, Minutes: 300, Reset: 1893474000}) {
			t.Fatalf("session = %+v", got[0])
		}
		if got[1] != (Window{Plan: "team", Used: 68, Minutes: 10080, Reset: 1893542400}) {
			t.Fatalf("weekly = %+v", got[1])
		}
		if got[2] != (Window{Plan: "team", Label: "Fable", Used: 37, Minutes: 10080, Reset: 1893715200}) {
			t.Fatalf("fable = %+v", got[2])
		}
	})

	t.Run("claude team monthly spend fallback when session and weekly are absent", func(t *testing.T) {
		payload := `{
			"five_hour": null,
			"seven_day": null,
			"limits": [],
			"spend": {
				"used": {"amount_minor": 2500, "exponent": 2, "currency": "USD"},
				"cap": {"money": {"amount_minor": 10000, "exponent": 2, "currency": "USD"}},
				"enabled": true
			}
		}`
		got, err := ParseClaudeOAuth([]byte(payload), "team")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 1 || got[0] != (Window{Plan: "team", Label: "Monthly", Used: 25, Minutes: 43200, Reset: 0}) {
			t.Fatalf("got = %+v", got)
		}
	})

	t.Run("claude team extra_usage monthly fallback", func(t *testing.T) {
		payload := `{
			"five_hour": null,
			"seven_day": null,
			"extra_usage": {
				"is_enabled": true,
				"monthly_limit": 5000,
				"used_credits": 1250
			}
		}`
		got, err := ParseClaudeOAuth([]byte(payload), "team")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 1 || got[0] != (Window{Plan: "team", Label: "Monthly", Used: 25, Minutes: 43200, Reset: 0}) {
			t.Fatalf("got = %+v", got)
		}
	})

	t.Run("null resets_at becomes zero and utilization is clamped", func(t *testing.T) {
		payload := `{
			"five_hour": {"utilization": 135, "resets_at": null},
			"seven_day": {"utilization": -5, "resets_at": "1893456000"}
		}`
		got, err := ParseClaudeOAuth([]byte(payload), "")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 2 || got[0].Used != 100 || got[0].Reset != 0 || got[1].Used != 0 || got[1].Reset != 1893456000 {
			t.Fatalf("got = %+v", got)
		}
	})

	t.Run("plan formatting and http error parsing", func(t *testing.T) {
		if p := formatClaudePlan("max", "default_claude_max_20x"); p != "max_20x" {
			t.Fatalf("plan = %q", p)
		}
		if p := formatClaudePlan("team", "default_claude_team"); p != "team" {
			t.Fatalf("plan = %q", p)
		}
		if err := claudeOAuthHTTPError(429, nil); err.Error() != "Claude usage is rate limited right now." {
			t.Fatalf("429 err = %v", err)
		}
		if err := claudeOAuthHTTPError(403, []byte(`{"error":{"message":"Missing scope user:profile"}}`)); err.Error() != "Missing scope user:profile" {
			t.Fatalf("403 err = %v", err)
		}
	})
}
