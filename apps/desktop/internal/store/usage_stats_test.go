package store

import (
	"context"
	"math"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

func TestUsageRollupAndBackfill(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.db")
	rates := usage.LoadRates("")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	th, _, err := s.CreateThread(model.Thread{ID: "chat1", Repo: "/sample", Title: "Build"})
	if err != nil {
		t.Fatal(err)
	}
	complete := func(id, provider, name string, u model.Usage) {
		t.Helper()
		_, _, err = s.StartTurn(model.Turn{ID: id, ThreadID: th.ID}, model.Item{}, provider, name, model.TurnSettings{})
		if err != nil {
			t.Fatal(err)
		}
		_, err = s.CompleteTurn(th.ID, id, "completed", model.ThreadCompleted, u)
		if err != nil {
			t.Fatal(err)
		}
	}
	complete("a", "codex", "gpt-5", model.Usage{InputTokens: 100, OutputTokens: 20, CachedTokens: 50})
	complete("b", "codex", "gpt-5", model.Usage{InputTokens: 160, OutputTokens: 40, CachedTokens: 75})
	if err = s.ForkChat(th, "fork", "remote", 2); err != nil {
		t.Fatal(err)
	}
	_, err = s.CompleteTurn(th.ID, "b", "completed", model.ThreadCompleted, model.Usage{})
	if err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		stats, err := s.UsageStats(context.Background(), 90, "codex", time.Now(), rates.Find)
		if err != nil {
			t.Fatal(err)
		}
		if stats.Chats != 1 || len(stats.Buckets) != 1 || len(stats.Sessions) != 1 {
			t.Fatalf("%+v", stats)
		}
		b := stats.Buckets[0]
		if b.Input != 85 || b.Cached != 75 || b.Output != 40 || b.Turns != 2 || b.Unpriced != 0 || b.Cost < 0.000515 || b.Cost > 0.000517 {
			t.Fatalf("%+v", b)
		}
	}
	check()
	_, err = s.db.Exec("DROP TABLE usage_turn; DROP TABLE usage_windows")
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	check()
	complete("c", "claude", "opus", model.Usage{InputTokens: 50, CostKnown: true})
	complete("first-cost", "claude", "opus", model.Usage{CostKnown: true, CostUSD: 1.75})
	complete("next-cost", "claude", "opus", model.Usage{CostKnown: true, CostUSD: 2.5})
	complete("d", "claude", "opus", model.Usage{OutputTokens: 5})
	stats, err := s.UsageStats(context.Background(), 7, "", time.Now(), rates.Find)
	if err != nil {
		t.Fatal(err)
	}
	session := stats.Sessions[0]
	if stats.Chats != 1 || session.Input+session.Cached+session.Output != 255 || !slices.Equal(session.Models, []string{"opus", "gpt-5"}) || session.Unpriced != 1 || session.Cost < 2.5005 || session.Cost > 2.5006 || session.Turns != 6 || stats.ProviderChats["claude"] != 1 {
		t.Fatalf("%+v", stats)
	}
	later, err := s.UsageStats(context.Background(), 30, "", time.Now().AddDate(0, 0, 31), rates.Find)
	if err != nil || later.Chats != 0 {
		t.Fatal(later, err)
	}
}

func TestQuotaHistoryScopedByAccountAndWindow(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Now()
	for _, key := range []string{"codex:a", "codex:b", "codex:a"} {
		if err = s.RecordUsageWindows(key, []usage.Window{{Used: 52, Minutes: 300, Reset: 1000}}, now); err != nil {
			t.Fatal(err)
		}
	}
	if err = s.RecordUsageWindows("codex:a", []usage.Window{{Used: 81, Minutes: 300, Reset: 1000}, {Used: 4, Minutes: 300, Reset: 2000}}, now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	for key, n := range map[string]int{"codex:a": 2, "codex:b": 1, "claude:a": 0} {
		w, err := s.UsageWindows(context.Background(), key, "")
		if err != nil || len(w) != n {
			t.Fatal(key, w, err)
		}
	}
}

func TestUsagePricesLongAndFastTurns(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	complete := func(id, tier string, u model.Usage) {
		t.Helper()
		if _, _, err := s.CreateThread(model.Thread{ID: id, Repo: "/sample"}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := s.StartTurn(model.Turn{ID: "turn-" + id, ThreadID: id}, model.Item{}, "codex", "gpt-6.3-astra", model.TurnSettings{ServiceTier: tier}); err != nil {
			t.Fatal(err)
		}
		if _, err := s.CompleteTurn(id, "turn-"+id, "completed", model.ThreadCompleted, u); err != nil {
			t.Fatal(err)
		}
	}
	base := model.Usage{InputTokens: 1e6, CachedTokens: 5e5, OutputTokens: 1e5}
	complete("standard", "default", base)
	complete("fast", "priority", base)
	long := base
	long.LongInput, long.LongCached, long.LongOutput, long.ContextTokens = 4e5, 2e5, 5e4, 300000
	complete("long", "", long)
	unsplit := base
	unsplit.ContextTokens = 300000
	complete("unsplit", "", unsplit)
	stats, err := s.UsageStats(context.Background(), 1, "", time.Now(), usage.LoadRates("").Find)
	if err != nil {
		t.Fatal(err)
	}
	if len(stats.Periods) != 24 || stats.Buckets[0].Period < stats.Periods[22] {
		t.Fatalf("%+v", stats)
	}
	want := map[string]float64{"standard": 8.2, "fast": 16.4, "long": 10.88, "unsplit": 14.4}
	for _, session := range stats.Sessions {
		if math.Abs(session.Cost-want[session.ID]) > 1e-9 {
			t.Errorf("%s: %v, want %v", session.ID, session.Cost, want[session.ID])
		}
	}
}

func TestUsageUpgradeKeepsHistory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.CreateThread(model.Thread{ID: "old", Repo: "/sample"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.StartTurn(model.Turn{ID: "a", ThreadID: "old"}, model.Item{}, "codex", "gpt-6.3-astra", model.TurnSettings{ServiceTier: "priority"}); err != nil {
		t.Fatal(err)
	}
	ended := formatTime(time.Now())
	if _, err = s.db.Exec(`DROP TABLE usage_turn;
CREATE TABLE usage_turn(id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, ended TEXT NOT NULL, provider TEXT NOT NULL,
 model TEXT NOT NULL, project_id TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, cached INTEGER NOT NULL, cost REAL, source TEXT NOT NULL);
CREATE INDEX usage_turn_period ON usage_turn(ended,provider);
CREATE TABLE usage_daily(day TEXT);
CREATE TRIGGER usage_turn_daily AFTER INSERT ON usage_turn BEGIN INSERT INTO usage_daily VALUES(NEW.source); END;
UPDATE turns SET usage_json='{"contextTokens":300000}' WHERE id='a';`); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec(`INSERT INTO usage_turn VALUES('a','old',?1,'codex','gpt-6.3-astra','',1000000,100000,500000,NULL,''),
 ('b','gone',?1,'claude','opus','',10,5,0,1.5,'provider'),('c','gone',?1,'codex','gpt-6.3-astra','',1000000,100000,500000,99,'pricing')`, ended); err != nil {
		t.Fatal(err)
	}
	s.Close()
	for range 2 {
		if s, err = Open(path); err != nil {
			t.Fatal(err)
		}
		stats, err := s.UsageStats(context.Background(), 7, "", time.Now(), usage.LoadRates("").Find)
		if err != nil {
			t.Fatal(err)
		}
		total := 0.0
		for _, bucket := range stats.Buckets {
			total += bucket.Cost
		}
		if math.Abs(total-(28.8+1.5+8.2)) > 1e-9 || stats.Chats != 2 || len(stats.Sessions) != 1 {
			t.Fatalf("%v %+v", total, stats)
		}
		s.Close()
	}
}

func TestUsagePeriodsFollowLocalDays(t *testing.T) {
	zone := time.FixedZone("UTC+5", 5*3600)
	periods, start, key := usagePeriods(7, time.Date(2026, 12, 29, 1, 0, 0, 0, zone))
	if periods[0] != "2026-12-23" || periods[6] != "2026-12-29" || start.UTC().Format(time.RFC3339) != "2026-12-22T19:00:00Z" {
		t.Fatal(periods, start)
	}
	if got := key(time.Date(2026, 12, 28, 20, 0, 0, 0, time.UTC)); got != "2026-12-29" {
		t.Fatal(got)
	}
}
