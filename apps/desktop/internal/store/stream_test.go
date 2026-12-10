package store

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func openStreamStore(t *testing.T) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "hunklo.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if _, _, err := s.CreateThread(model.Thread{ID: "th", Repo: "/tmp/repo", Title: "Stream", Provider: "claude"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.StartTurn(model.Turn{ID: "turn", ThreadID: "th"}, model.Item{ID: "user", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"go"}`)}, "claude", "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestStreamedOutputIsCappedOnce(t *testing.T) {
	s := openStreamStore(t)
	if _, err := s.StartItem("th", model.Item{ID: "cmd", TurnID: "turn", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"yes"}`)}); err != nil {
		t.Fatal(err)
	}
	chunk := strings.Repeat("y\n", 8*1024)
	var deltas []ItemDelta
	for range 10 {
		deltas = append(deltas, ItemDelta{TurnID: "turn", ItemID: "cmd", Delta: chunk})
	}
	evs, err := s.AppendItemDeltas("th", deltas)
	if err != nil {
		t.Fatal(err)
	}
	if len(evs) != 5 {
		t.Fatalf("expected deltas to stop after the cap, got %d events", len(evs))
	}
	again, err := s.AppendItemDeltas("th", deltas[:1])
	if err != nil || len(again) != 0 {
		t.Fatalf("delta after cap: %d %v", len(again), err)
	}
	it, err := s.GetItem("th", "cmd")
	if err != nil {
		t.Fatal(err)
	}
	var cmd model.CommandPayload
	_ = json.Unmarshal(it.Payload, &cmd)
	if len(cmd.Output) != MaxStreamedText+len(streamTruncatedMarker) || !strings.HasSuffix(cmd.Output, streamTruncatedMarker) {
		t.Fatalf("output length %d", len(cmd.Output))
	}
	var streamed strings.Builder
	for _, ev := range evs {
		var d model.ItemDeltaEventData
		_ = json.Unmarshal(ev.Data, &d)
		streamed.WriteString(d.Delta)
	}
	if streamed.String() != cmd.Output {
		t.Fatal("events do not add up to the stored output")
	}
}

func TestBackgroundItemsOutliveTheirTurn(t *testing.T) {
	s := openStreamStore(t)
	if _, err := s.StartItem("th", model.Item{ID: "bg", TurnID: "turn", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"make","background":true}`)}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartItem("th", model.Item{ID: "fg", TurnID: "turn", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"ls"}`)}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CompleteTurn("th", "turn", "completed", model.ThreadCompleted, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	bg, _ := s.GetItem("th", "bg")
	fg, _ := s.GetItem("th", "fg")
	if bg.Status != model.ItemInProgress || fg.Status != model.ItemCompleted {
		t.Fatalf("bg %s fg %s", bg.Status, fg.Status)
	}
	ev, err := s.UpdateItem("th", model.Item{ID: "bg", TurnID: "turn", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"make","background":true,"output":"50%"}`)})
	if err != nil || ev.Type != model.EventItemUpdated {
		t.Fatalf("update: %+v %v", ev, err)
	}
	if _, err := s.RecoverRunningThreads(); err != nil {
		t.Fatal(err)
	}
	bg, _ = s.GetItem("th", "bg")
	if bg.Status != model.ItemFailed {
		t.Fatalf("background item after restart: %s", bg.Status)
	}
	state, err := s.GetThreadState("th")
	if err != nil || len(state.Items) != 0 || len(state.Turns) != 1 {
		t.Fatalf("state read: items %d turns %d %v", len(state.Items), len(state.Turns), err)
	}
	recent, err := s.RecentItems("th", 2)
	if err != nil || len(recent) != 2 || recent[0].ID != "bg" || recent[1].ID != "fg" {
		t.Fatalf("recent items: %+v %v", recent, err)
	}
}
