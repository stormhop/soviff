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
