package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

func TestUsageRollupAndBackfill(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.db")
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
		stats, err := s.UsageStats(context.Background(), 90, "codex", time.Now())
		if err != nil {
			t.Fatal(err)
		}
		if stats.Chats != 1 || len(stats.Daily) != 1 || len(stats.Sessions) != 1 {
			t.Fatalf("%+v", stats)
		}
		b := stats.Daily[0]
		if b.Tokens != 200 || b.Turns != 2 || b.InferredTurns != 2 || b.Inferred < 0.000515 || b.Inferred > 0.000517 {
			t.Fatalf("%+v", b)
		}
	}
	check()
	_, err = s.db.Exec("DROP TABLE usage_daily; DROP TABLE usage_turn; DROP TABLE usage_windows")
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
	stats, err := s.UsageStats(context.Background(), 7, "", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if stats.Chats != 1 || stats.Sessions[0].Tokens != 255 || stats.Sessions[0].Model != "Multiple models" || stats.Sessions[0].ReportedTurns != 3 || stats.Sessions[0].Reported != 2.5 || stats.Sessions[0].Turns != 6 {
		t.Fatalf("%+v", stats)
	}
	later, err := s.UsageStats(context.Background(), 30, "", time.Now().AddDate(0, 0, 31))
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
