package usage

import (
	"os"
	"reflect"
	"slices"
	"testing"
)

func TestRecordedLimits(t *testing.T) {
	for _, name := range []string{"codex/rate-limits-example", "codex/rate-limits-unauthenticated", "claude/rate-limit-example"} {
		data, err := os.ReadFile("../provider/testdata/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		w := ParseCodex(data).Windows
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
		report, err := ParseClaudeOAuth([]byte(payload), "team")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		got := report.Windows
		if len(got) != 3 {
			t.Fatalf("expected 3 windows (session, weekly, fable), got %+v", got)
		}
		if got[0] != (Window{Used: 42.5, Minutes: 300, Reset: 1893474000}) {
			t.Fatalf("session = %+v", got[0])
		}
		if got[1] != (Window{Used: 68, Minutes: 10080, Reset: 1893542400}) {
			t.Fatalf("weekly = %+v", got[1])
		}
		if got[2] != (Window{Label: "Fable", Used: 37, Minutes: 10080, Reset: 1893715200}) {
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
		report, err := ParseClaudeOAuth([]byte(payload), "team")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		got := report.Windows
		if len(got) != 1 || got[0] != (Window{Label: "Monthly", Used: 25, Minutes: 43200, Reset: 0}) {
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
		report, err := ParseClaudeOAuth([]byte(payload), "team")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		got := report.Windows
		if len(got) != 1 || got[0] != (Window{Label: "Monthly", Used: 25, Minutes: 43200, Reset: 0}) {
			t.Fatalf("got = %+v", got)
		}
	})

	t.Run("null resets_at becomes zero and utilization is clamped", func(t *testing.T) {
		payload := `{
			"five_hour": {"utilization": 135, "resets_at": null},
			"seven_day": {"utilization": -5, "resets_at": "1893456000"}
		}`
		report, err := ParseClaudeOAuth([]byte(payload), "")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		got := report.Windows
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

func amount(v float64) *float64 { return &v }

func TestCodexWorkspacePlans(t *testing.T) {
	for name, tc := range map[string]struct {
		limits string
		want   Report
	}{
		"team windows win over the seat cap": {
			`{"planType":"team","primary":{"usedPercent":130,"windowDurationMins":299,"resetsAt":5},"secondary":{"usedPercent":7},"individualLimit":{"limit":"100","used":"90","remainingPercent":10,"resetsAt":9}}`,
			Report{Plan: "team", Windows: []Window{{Used: 100, Minutes: 300, Reset: 5}, {Used: 7, Minutes: 10080}}},
		},
		"enterprise seat cap": {
			`{"planType":"enterprise","primary":null,"secondary":null,"individualLimit":{"limit":"100","used":"90","remainingPercent":10,"resetsAt":9}}`,
			Report{Plan: "enterprise", Windows: []Window{{Label: "Monthly", Used: 90, Minutes: 43200, Reset: 9}}},
		},
		"usage based credits": {
			`{"planType":"enterprise_cbp_usage_based","credits":{"hasCredits":true,"unlimited":false,"balance":"1250.5"}}`,
			Report{Plan: "enterprise_cbp_usage_based", Credits: &Credits{Unit: "credits", Balance: amount(1250.5)}},
		},
		"unlimited credits": {
			`{"planType":"business","credits":{"hasCredits":false,"unlimited":true,"balance":null}}`,
			Report{Plan: "business", Credits: &Credits{Unit: "credits", Unlimited: true}},
		},
		"no credits bought": {
			`{"planType":"plus","credits":{"hasCredits":false,"unlimited":false,"balance":"0"}}`,
			Report{Plan: "plus"},
		},
	} {
		if got := ParseCodex([]byte(`{"rateLimits":` + tc.limits + `}`)); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestCodexLiveUpdatesKeepThePlanAndOtherWindows(t *testing.T) {
	var c Cache
	c.PutCodex("codex:", []byte(`{"rateLimits":{"planType":"team","primary":{"usedPercent":10,"windowDurationMins":300},"secondary":{"usedPercent":20,"windowDurationMins":10080},"credits":{"hasCredits":true,"unlimited":false,"balance":"5"}}}`), &CodexResetCredits{AvailableCount: 1})
	if c.MergeCodex("codex:", []byte(`{"rateLimits":{"limitId":"codex_other","primary":{"usedPercent":99,"windowDurationMins":300}}}`)) {
		t.Fatal("another model's quota replaced the main one")
	}
	c.MergeCodex("codex:", []byte(`{"rateLimits":{"limitId":"codex","primary":{"usedPercent":30,"windowDurationMins":300},"individualLimit":{"remainingPercent":50}}}`))
	windows, _, resets, _ := c.Snapshot("codex:")
	plan, credits := c.Billing("codex:")
	if !slices.Equal(windows, []Window{{Used: 30, Minutes: 300}, {Used: 20, Minutes: 10080}}) || plan != "team" || credits == nil || *credits.Balance != 5 || resets == nil {
		t.Fatalf("%+v %q %+v %+v", windows, plan, credits, resets)
	}
	c.MergeCodex("codex:seat", []byte(`{"rateLimits":{"individualLimit":{"remainingPercent":0,"resetsAt":77}}}`))
	if c.Reset("codex:seat") != 77 {
		t.Fatalf("exhausted seat cap has no reset: %+v", c.Get("codex:seat"))
	}
}

func TestClaudeWorkspacePlans(t *testing.T) {
	money := func(v string) string { return `{"amount_minor":` + v + `,"exponent":2,"currency":"EUR"}` }
	for name, tc := range map[string]struct {
		plan, body string
		want       Report
	}{
		"enterprise cap": {"enterprise", `{"spend":{"enabled":true,"used":` + money("2500") + `,"limit":` + money("10000") + `}}`,
			Report{Plan: "enterprise", Windows: []Window{{Label: "Monthly", Used: 25, Minutes: 43200}}, Credits: &Credits{Unit: "currency", Currency: "EUR", Spent: amount(25), Limit: amount(100)}}},
		"enterprise without a cap": {"enterprise", `{"spend":{"enabled":true,"used":` + money("2500") + `,"limit":null,"cap":null,"balance":null,"percent":0}}`,
			Report{Plan: "enterprise", Credits: &Credits{Unit: "currency", Currency: "EUR", Spent: amount(25)}}},
		"team seat without extra usage": {"team", `{"five_hour":{"utilization":5},"spend":{"enabled":false,"used":` + money("0") + `,"limit":` + money("10000") + `}}`,
			Report{Plan: "team", Windows: []Window{{Used: 5, Minutes: 300}}}},
		"plan without any limits": {"enterprise", `{}`, Report{Plan: "enterprise"}},
	} {
		if got, err := ParseClaudeOAuth([]byte(tc.body), tc.plan); err != nil || !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: %+v %v", name, got, err)
		}
	}
}

func TestClaudeLiveLimitKeepsThePlan(t *testing.T) {
	var c Cache
	c.PutReport("claude:", Report{Plan: "team", Windows: []Window{{Label: "Fable", Used: 5, Minutes: 10080}}})
	c.MergeClaude("claude:", Window{Used: 50, Minutes: 10080})
	if plan, _ := c.Billing("claude:"); plan != "team" || len(c.Get("claude:")) != 2 {
		t.Fatalf("%q %+v", plan, c.Get("claude:"))
	}
}

func TestAntigravityErrorAndUnscheduledReset(t *testing.T) {
	if _, err := ParseAntigravity([]byte(`{"status":"ERROR","error":"Not entitled"}`)); err == nil || err.Error() != "Not entitled" {
		t.Fatal(err)
	}
	got, err := ParseAntigravity([]byte(`{"groups":[{"name":"G","buckets":[{"name":"W","window":"weekly","remaining_fraction":1,"reset_time":"0001-01-01T00:00:00Z"}]}]}`))
	if err != nil || len(got) != 1 || got[0].Reset != 0 {
		t.Fatalf("%+v %v", got, err)
	}
}
