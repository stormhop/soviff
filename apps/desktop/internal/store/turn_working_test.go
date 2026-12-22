package store

import (
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestTurnWorkStartsWithFirstAgentOutput(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, _, err := s.CreateThread(model.Thread{ID: "chat", Repo: "/tmp/repo", Provider: "fake"}); err != nil {
		t.Fatal(err)
	}
	sent := time.Now().UTC().Add(-time.Minute)
	prompt := model.Item{ID: "prompt", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"go"}`)}
	if _, _, err := s.StartTurn(model.Turn{ID: "turn", ThreadID: "chat", StartedAt: sent}, prompt, "fake", "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	read := func() model.Turn {
		t.Helper()
		snap, err := s.GetThread("chat")
		if err != nil || len(snap.Turns) != 1 {
			t.Fatalf("read turn: %+v, %v", snap.Turns, err)
		}
		return snap.Turns[0]
	}
	if _, err := s.StartItem("chat", model.Item{ID: "notice", TurnID: "turn", Kind: model.ItemStatusNotice, Payload: json.RawMessage(`{}`)}); err != nil {
		t.Fatal(err)
	}
	if turn := read(); !turn.WorkingAt.IsZero() {
		t.Fatalf("work started before agent output: %v", turn.WorkingAt)
	}
	if _, err := s.StartItem("chat", model.Item{ID: "thought", TurnID: "turn", Kind: model.ItemReasoning, Payload: json.RawMessage(`{}`)}); err != nil {
		t.Fatal(err)
	}
	first := read()
	if first.WorkingAt.Sub(sent) < time.Minute || !first.StartedAt.Equal(sent) {
		t.Fatalf("unexpected turn times: %+v", first)
	}
	if _, err := s.CompleteItem("chat", model.Item{ID: "answer", TurnID: "turn", Kind: model.ItemAssistantMessage, Payload: json.RawMessage(`{"text":"done"}`)}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CompleteTurn("chat", "turn", "completed", model.ThreadCompleted, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	if done := read(); !done.WorkingAt.Equal(first.WorkingAt) {
		t.Fatalf("work start moved from %v to %v", first.WorkingAt, done.WorkingAt)
	}
}
