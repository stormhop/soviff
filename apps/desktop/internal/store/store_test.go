package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func TestStoreEventSeqOrderAndReplay(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "hunklo.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	sub, unsub := s.Hub().Subscribe(128)
	defer unsub()

	th, ev1, err := s.CreateThread(model.Thread{
		ID:       "th-1",
		Repo:     "/tmp/repo",
		Title:    "First thread",
		Provider: "codex",
		Model:    "gpt-5",
	})
	if err != nil {
		t.Fatal(err)
	}
	if ev1.Seq != 1 || th.Status != model.ThreadIdle {
		t.Fatalf("unexpected thread create: %+v %+v", th, ev1)
	}

	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			_, _, err := s.UpdateThread("th-1", func(tr *model.Thread) error {
				tr.Title = fmt.Sprintf("Title %d", n)
				return nil
			})
			if err != nil {
				t.Errorf("update %d: %v", n, err)
			}
		}(i)
	}
	wg.Wait()

	all, err := s.Replay(0, "", 100)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 21 {
		t.Fatalf("expected 21 events, got %d", len(all))
	}
	for i := 1; i < len(all); i++ {
		if all[i].Seq <= all[i-1].Seq {
			t.Fatalf("seq not strictly increasing: %d <= %d", all[i].Seq, all[i-1].Seq)
		}
	}

	partial, err := s.Replay(10, "th-1", 100)
	if err != nil {
		t.Fatal(err)
	}
	if len(partial) != 11 || partial[0].Seq != 11 {
		t.Fatalf("unexpected partial replay: len=%d first=%v", len(partial), partial)
	}

	for i := 0; i < 21; i++ {
		ev := <-sub
		if ev.Seq != uint64(i+1) {
			t.Fatalf("subscriber seq mismatch: got %d want %d", ev.Seq, i+1)
		}
	}
}

func TestStoreTransactionRollback(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "hunklo.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	if _, _, err := s.CreateThread(model.Thread{ID: "th-rb", Repo: "/tmp/repo", Title: "Original"}); err != nil {
		t.Fatal(err)
	}
	sub, unsub := s.Hub().Subscribe(16)
	defer unsub()

	boom := errors.New("abort update")
	_, _, err = s.UpdateThread("th-rb", func(tr *model.Thread) error {
		tr.Title = "Should Not Persist"
		return boom
	})
	if !errors.Is(err, boom) {
		t.Fatalf("expected boom error, got %v", err)
	}

	snap, err := s.GetThread("th-rb")
	if err != nil {
		t.Fatal(err)
	}
	if snap.Thread.Title != "Original" || snap.Seq != 1 {
		t.Fatalf("rollback failed: title=%q seq=%d", snap.Thread.Title, snap.Seq)
	}
	select {
	case ev := <-sub:
		t.Fatalf("unexpected event published after rollback: %+v", ev)
	default:
	}
}

func TestStoreEventWindowTrim(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "hunklo.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.MaxEventsPerThread = 5

	if _, _, err := s.CreateThread(model.Thread{ID: "th-win", Repo: "/tmp/repo", Title: "Window"}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 10; i++ {
		if _, err := s.SetThreadStatus("th-win", model.ThreadRunning); err != nil {
			t.Fatal(err)
		}
	}
	evs, err := s.Replay(0, "th-win", 100)
	if err != nil {
		t.Fatal(err)
	}
	if len(evs) != 5 || evs[0].Seq != 7 || evs[4].Seq != 11 {
		t.Fatalf("expected last 5 events (seq 7..11), got %+v", evs)
	}
}

func TestHubDisconnectsSlowClient(t *testing.T) {
	hub := NewHub()
	defer hub.Close()

	slowCh, slowUnsub := hub.Subscribe(2)
	defer slowUnsub()
	fastCh, fastUnsub := hub.Subscribe(16)
	defer fastUnsub()

	for i := uint64(1); i <= 5; i++ {
		hub.Publish(model.Event{Seq: i, Type: model.EventThreadStatus})
	}

	count := 0
	for range slowCh {
		count++
	}
	if count != 2 {
		t.Fatalf("expected slow client to receive 2 buffered events then close, got %d", count)
	}

	for i := uint64(1); i <= 5; i++ {
		ev, ok := <-fastCh
		if !ok || ev.Seq != i {
			t.Fatalf("fast client missed event %d: ok=%v ev=%+v", i, ok, ev)
		}
	}
}

func TestStorePersistenceAcrossReopen(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "hunklo.db")
	s, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}

	if _, _, err := s.CreateThread(model.Thread{ID: "th-p", Repo: "/tmp/repo", Title: "Persist", Provider: "codex"}); err != nil {
		t.Fatal(err)
	}
	userPayload, _ := json.Marshal(model.MessagePayload{Text: "hello"})
	if _, _, err := s.StartTurn(
		model.Turn{ID: "turn-1", ThreadID: "th-p"},
		model.Item{ID: "item-1", Kind: model.ItemUserMessage, Payload: userPayload},
		"codex", "gpt-5", model.TurnSettings{Mode: "auto"},
	); err != nil {
		t.Fatal(err)
	}
	asstPayload, _ := json.Marshal(model.MessagePayload{Text: "hel"})
	if _, err := s.StartItem("th-p", model.Item{ID: "item-2", TurnID: "turn-1", Kind: model.ItemAssistantMessage, Payload: asstPayload}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AppendItemDelta("th-p", "turn-1", "item-2", "lo!"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RequestApproval(model.Approval{ID: "app-1", ThreadID: "th-p", TurnID: "turn-1", ItemID: "item-2", Kind: "command", Summary: "Run tests"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.ResolveApproval("app-1", "allow"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.EnqueueMessage(model.QueuedMessage{ID: "q-1", ThreadID: "th-p", Prompt: "next step"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveCheckpoint(model.Checkpoint{ID: "cp-1", ThreadID: "th-p", TurnID: "turn-1", Phase: "before", Ref: "refs/hunklo/checkpoints/th-p/turn-1-before", Commit: "abc123"}); err != nil {
		t.Fatal(err)
	}
	if err := s.SetSetting("harness.defaults", `{"mode":"auto"}`); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	s2, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()

	if _, err := s2.RecoverRunningThreads(); err != nil {
		t.Fatal(err)
	}
	snap, err := s2.GetThread("th-p")
	if err != nil {
		t.Fatal(err)
	}
	if snap.Thread.Status != model.ThreadStopped {
		t.Fatalf("expected recovered status stopped, got %s", snap.Thread.Status)
	}
	if len(snap.Turns) != 1 || len(snap.Items) != 2 || len(snap.Approvals) != 1 || len(snap.Queue) != 1 || len(snap.Checkpoints) != 1 {
		t.Fatalf("unexpected snapshot counts: turns=%d items=%d approvals=%d queue=%d checkpoints=%d",
			len(snap.Turns), len(snap.Items), len(snap.Approvals), len(snap.Queue), len(snap.Checkpoints))
	}
	var msg model.MessagePayload
	_ = json.Unmarshal(snap.Items[1].Payload, &msg)
	if msg.Text != "hello!" {
		t.Fatalf("expected delta merged to 'hello!', got %q", msg.Text)
	}
	val, ok, err := s2.GetSetting("harness.defaults")
	if err != nil || !ok || val != `{"mode":"auto"}` {
		t.Fatalf("unexpected setting: val=%q ok=%v err=%v", val, ok, err)
	}
}

func TestUnreadThreadSurvivesEventTrimmingAndRestart(t *testing.T) {
	file := filepath.Join(t.TempDir(), "state.db")
	s, err := Open(file)
	if err != nil {
		t.Fatal(err)
	}
	s.MaxEventsPerThread = 1
	th, _, err := s.CreateThread(model.Thread{ID: "unread", Repo: "/repo"})
	if err != nil {
		t.Fatal(err)
	}
	ev, err := s.RequestApproval(model.Approval{ID: "approval", ThreadID: th.ID, Kind: "command"})
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(file)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	unread := func() bool {
		t.Helper()
		snap, err := s.GetThread(th.ID)
		if err != nil {
			t.Fatal(err)
		}
		return snap.Thread.Unread
	}
	if !unread() {
		t.Fatal("unread event lost after trimming")
	}
	if err = s.MarkThreadRead(th.ID, ev.Seq-1); err != nil || !unread() {
		t.Fatalf("old reader cleared notification: %v", err)
	}
	if err = s.MarkThreadRead(th.ID, ev.Seq); err != nil || unread() {
		t.Fatalf("notification still unread: %v", err)
	}
}

func TestLateApprovalCannotReopenCompletedTurn(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	th, _, err := s.CreateThread(model.Thread{ID: "thread", Repo: "/repo"})
	if err != nil {
		t.Fatal(err)
	}
	turn, _, err := s.StartTurn(model.Turn{ID: "turn", ThreadID: th.ID}, model.Item{}, "fake", "", model.TurnSettings{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.CompleteTurn(th.ID, turn.ID, "completed", model.ThreadCompleted, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.RequestApproval(model.Approval{ID: "late", ThreadID: th.ID, TurnID: turn.ID}); err == nil {
		t.Fatal("late approval was accepted")
	}
	snapshot, err := s.GetThread(th.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.Approvals) != 0 || snapshot.Thread.Status != model.ThreadCompleted {
		t.Fatalf("late approval changed the completed thread: %+v", snapshot)
	}
}
