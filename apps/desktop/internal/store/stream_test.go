package store

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func openStreamStore(t *testing.T) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "soviff.db"))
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

func TestOutputCanContainTruncationMarker(t *testing.T) {
	s := openStreamStore(t)
	if _, err := s.StartItem("th", model.Item{ID: "cmd", TurnID: "turn", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"printf"}`)}); err != nil {
		t.Fatal(err)
	}
	first := "literal output" + streamTruncatedMarker
	second := " continued"
	for _, part := range []string{first, second} {
		if _, err := s.AppendItemDelta("th", "turn", "cmd", part); err != nil {
			t.Fatal(err)
		}
	}
	item, err := s.GetItem("th", "cmd")
	if err != nil {
		t.Fatal(err)
	}
	var cmd model.CommandPayload
	if err := json.Unmarshal(item.Payload, &cmd); err != nil {
		t.Fatal(err)
	}
	if cmd.Output != first+second {
		t.Fatalf("output = %q", cmd.Output)
	}
}

func TestStreamedOutputStopsAfterUTF8BoundaryTruncation(t *testing.T) {
	s := openStreamStore(t)
	if _, err := s.StartItem("th", model.Item{ID: "cmd", TurnID: "turn", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"printf"}`)}); err != nil {
		t.Fatal(err)
	}
	prefix := strings.Repeat("x", MaxStreamedText-1)
	if _, err := s.AppendItemDelta("th", "turn", "cmd", prefix); err != nil {
		t.Fatal(err)
	}
	event, err := s.AppendItemDelta("th", "turn", "cmd", "🦉tail")
	if err != nil {
		t.Fatal(err)
	}
	var delta model.ItemDeltaEventData
	if err := json.Unmarshal(event.Data, &delta); err != nil || delta.Delta != streamTruncatedMarker {
		t.Fatalf("truncation delta = %q, err=%v", delta.Delta, err)
	}
	if next, err := s.AppendItemDelta("th", "turn", "cmd", "continued"); err != nil || next.Seq != 0 {
		t.Fatalf("delta after truncation = %+v, err=%v", next, err)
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

func TestLongAssistantStreamMatchesSavedMessage(t *testing.T) {
	s := openStreamStore(t)
	for _, kind := range []model.ItemKind{model.ItemAssistantMessage, model.ItemReasoning} {
		id := string(kind)
		if _, err := s.StartItem("th", model.Item{ID: id, TurnID: "turn", Kind: kind, Payload: json.RawMessage(`{"text":""}`)}); err != nil {
			t.Fatal(err)
		}
		text := "a" + strings.Repeat("ж", MaxStreamedText/2) + streamTruncatedMarker
		for _, part := range []string{text, "🦉 END"} {
			ev, err := s.AppendItemDelta("th", "turn", id, part)
			var delta model.ItemDeltaEventData
			if err != nil || json.Unmarshal(ev.Data, &delta) != nil || delta.Delta != part {
				t.Fatalf("%s delta: %v", kind, err)
			}
		}
		got, err := s.GetItem("th", id)
		var payload model.MessagePayload
		if err != nil || json.Unmarshal(got.Payload, &payload) != nil || payload.Text != text+"🦉 END" {
			t.Fatalf("%s length=%d err=%v", kind, len(payload.Text), err)
		}
	}
}

func TestItemUpdatesKeepOnlyTheLatestEvent(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "soviff.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, _, err := s.CreateThread(model.Thread{ID: "chat", Repo: "/repo", Provider: "fake"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.StartTurn(model.Turn{ID: "turn", ThreadID: "chat"}, model.Item{ID: "prompt", TurnID: "turn", Kind: model.ItemUserMessage}, "fake", "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	since, err := s.LatestSeq()
	if err != nil {
		t.Fatal(err)
	}
	card := func(id, label string) model.Item {
		payload, _ := json.Marshal(model.SubagentPayload{Label: label})
		return model.Item{ID: id, TurnID: "turn", Kind: model.ItemSubagent, Payload: payload}
	}
	for _, id := range []string{"one", "two"} {
		if _, err := s.StartItem("chat", card(id, "start")); err != nil {
			t.Fatal(err)
		}
	}
	for _, label := range []string{"first", "second", "third"} {
		for _, id := range []string{"one", "two"} {
			if _, err := s.UpdateItem("chat", card(id, label)); err != nil {
				t.Fatal(err)
			}
		}
	}
	updates := func() map[string]string {
		events, err := s.Replay(since, "chat", 0)
		if err != nil {
			t.Fatal(err)
		}
		found := map[string]string{}
		for _, ev := range events {
			if ev.Type != model.EventItemUpdated {
				continue
			}
			if found[ev.ItemID] != "" {
				t.Fatalf("%s has more than one stored update", ev.ItemID)
			}
			found[ev.ItemID] = string(ev.Data)
		}
		return found
	}
	if got := updates(); len(got) != 2 || !strings.Contains(got["one"], "third") || !strings.Contains(got["two"], "third") {
		t.Fatalf("updates: %v", got)
	}
	if _, err := s.CompleteItem("chat", card("one", "done")); err != nil {
		t.Fatal(err)
	}
	if got := updates(); len(got) != 1 || got["two"] == "" {
		t.Fatalf("updates after completion: %v", got)
	}
}

func TestRestartClosesItemsStuckInFinishedChats(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "soviff.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, _, err := s.CreateThread(model.Thread{ID: "chat", Repo: "/repo", Provider: "fake", Status: model.ThreadCompleted}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO turns(id,thread_id,turn_index,status,started_at) VALUES('turn','chat',1,'completed','2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartItem("chat", model.Item{ID: "card", TurnID: "turn", Kind: model.ItemSubagent, Payload: json.RawMessage(`{"status":"working"}`)}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RecoverRunningThreads(); err != nil {
		t.Fatal(err)
	}
	if it, err := s.GetItem("chat", "card"); err != nil || it.Status != model.ItemFailed {
		t.Fatalf("item: %+v %v", it, err)
	}
}
