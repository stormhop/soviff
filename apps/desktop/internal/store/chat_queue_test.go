package store

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func TestQueuePauseReturnedSendAllAndFindApproval(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "queue.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	_, _, err = s.CreateThread(model.Thread{
		ID:       "th-q",
		Repo:     "/tmp/repo",
		Title:    "Queue test",
		Provider: "claude",
		Model:    "sonnet",
	})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := s.EnqueueMessage(model.QueuedMessage{
		ID:        "q-1",
		ThreadID:  "th-q",
		Prompt:    "first follow-up",
		CreatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatalf("enqueue 1: %v", err)
	}
	if _, err := s.EnqueueMessage(model.QueuedMessage{
		ID:        "q-2",
		ThreadID:  "th-q",
		Prompt:    "second follow-up",
		CreatedAt: time.Now().UTC().Add(time.Millisecond),
	}); err != nil {
		t.Fatal(err)
	}

	if err := s.SetQueuePause("th-q", true, "stopped"); err != nil {
		t.Fatal(err)
	}
	snap, err := s.GetThread("th-q")
	if err != nil {
		t.Fatal(err)
	}
	if !snap.Thread.QueuePaused || snap.Thread.QueuePauseReason != "stopped" {
		t.Fatalf("expected queue paused, got paused=%v reason=%q", snap.Thread.QueuePaused, snap.Thread.QueuePauseReason)
	}

	if err := s.MarkQueueItemReturned("th-q", "q-1", "workspace busy"); err != nil {
		t.Fatal(err)
	}
	snap, err = s.GetThread("th-q")
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Queue) != 2 || snap.Queue[0].State != "returned" || snap.Queue[0].ReturnError != "workspace busy" {
		t.Fatalf("expected returned queue item, got %+v", snap.Queue)
	}

	popped, err := s.PopAllWaitingQueue("th-q")
	if err != nil {
		t.Fatal(err)
	}
	if len(popped) != 1 || popped[0].ID != "q-2" {
		t.Fatalf("expected only waiting q-2 popped, got %+v", popped)
	}

	got, ok, err := s.PopQueuedMessageByID("th-q", "q-1")
	if err != nil || !ok || got.ID != "q-1" {
		t.Fatalf("PopQueuedMessageByID failed: ok=%v err=%v got=%+v", ok, err, got)
	}

	if _, _, err := s.StartTurn(
		model.Turn{ID: "turn-1", ThreadID: "th-q", Index: 1, Status: "running", StartedAt: time.Now().UTC()},
		model.Item{ID: "u-1", TurnID: "turn-1", Kind: model.ItemUserMessage, Status: model.ItemCompleted, Payload: []byte(`{"text":"go"}`)},
		"claude",
		"sonnet",
		model.TurnSettings{},
	); err != nil {
		t.Fatal(err)
	}

	ap := model.Approval{
		ID:          "ap-1",
		ThreadID:    "th-q",
		TurnID:      "turn-1",
		ItemID:      "item-1",
		Kind:        "plan",
		DisplayName: "Plan review",
		PersonOnly:  true,
		Summary:     "Review plan",
		Subject:     &model.ApprovalSubject{Kind: "plan", Text: "step 1"},
		Status:      "pending",
		CreatedAt:   time.Now().UTC(),
	}
	if _, err := s.RequestApproval(ap); err != nil {
		t.Fatal(err)
	}
	th, found, err := s.FindApprovalByID("ap-1")
	if err != nil {
		t.Fatal(err)
	}
	if th.ID != "th-q" || !found.PersonOnly || found.Subject == nil || found.Subject.Text != "step 1" {
		t.Fatalf("expected rich approval metadata restored, got th=%+v ap=%+v", th, found)
	}
	resolved, _, err := s.ResolveApprovalWithDetails("ap-1", "deny", "Please revise", nil, "user")
	if err != nil {
		t.Fatal(err)
	}
	if resolved.Decision != "deny" || resolved.Feedback != "Please revise" || resolved.ResolvedBy != "user" {
		t.Fatalf("unexpected resolved approval: %+v", resolved)
	}
}
