package api

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/agentsessions"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

func TestPastSubagentUsageIsRecoveredFromCodexLogs(t *testing.T) {
	home := t.TempDir()
	db, err := store.Open(filepath.Join(home, "soviff.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	const known, lost = "01a2bd52-cc22-7e11-b400-e96548a3e667", "01a2bd52-0000-7e11-b400-e96548a3e667"
	if _, _, err = db.CreateThread(model.Thread{ID: "chat", Repo: "/sample"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err = db.StartTurn(model.Turn{ID: "turn", ThreadID: "chat"}, model.Item{}, "codex", "gpt-6.3-astra", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	for _, agent := range []string{known, lost} {
		payload, _ := json.Marshal(model.SubagentPayload{Tool: "subAgentActivity", TaskID: agent})
		if _, err = db.RecordCompletedItem("chat", model.Item{ID: agent, TurnID: "turn", Kind: model.ItemSubagent, Payload: payload}); err != nil {
			t.Fatal(err)
		}
	}
	day := filepath.Join(home, ".codex", "sessions", "2026", "12", "28")
	if err = os.MkdirAll(day, 0o700); err != nil {
		t.Fatal(err)
	}
	at := time.Now().UTC().Add(-time.Minute).Format(time.RFC3339)
	log := `{"timestamp":"` + at + `","type":"turn_context","payload":{"turn_id":"parent","model":"gpt-6.3-astra"}}
{"timestamp":"` + at + `","type":"event_msg","payload":{"type":"thread_settings_applied","thread_settings":{"model":"gpt-6-luna","service_tier":"priority"}}}
{"timestamp":"` + at + `","type":"event_msg","payload":{"type":"task_started","turn_id":"one"}}
{"timestamp":"` + at + `","type":"event_msg","payload":{"type":"token_count","info":null}}
{"timestamp":"` + at + `","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":1100000},"last_token_usage":{"input_tokens":1000000,"cached_input_tokens":500000,"output_tokens":100000}}}}
{"timestamp":"` + at + `","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":1100000},"last_token_usage":{"input_tokens":1000000,"cached_input_tokens":500000,"output_tokens":100000}}}}`
	if err = os.WriteFile(filepath.Join(day, "rollout-2026-12-28T18-44-09-"+known+".jsonl"), []byte(log), 0o600); err != nil {
		t.Fatal(err)
	}
	a := &API{Harness: &Harness{db: db}}
	for range 2 {
		a.recoverAgentUsage(context.Background(), agentsessions.NewScanner(home))
		stats, err := db.UsageStats(context.Background(), 7, "", time.Now(), usage.LoadRates("").Find)
		if err != nil {
			t.Fatal(err)
		}
		if len(stats.Buckets) != 1 || stats.Chats != 1 || len(stats.Sessions) != 1 {
			t.Fatalf("%+v", stats)
		}
		b := stats.Buckets[0]
		if b.Model != "gpt-6-luna" || b.Turns != 0 || b.Input != 500000 || b.Cached != 500000 || b.Output != 100000 || b.Cost < 0.369 || b.Cost > 0.371 {
			t.Fatalf("%+v", b)
		}
	}
	if left, err := db.AgentsWithoutUsage(context.Background()); err != nil || len(left) != 0 {
		t.Fatal(left, err)
	}
}
