package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestStoreEventSeqOrderAndReplay(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "soviff.db"))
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
	s, err := Open(filepath.Join(t.TempDir(), "soviff.db"))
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
	s, err := Open(filepath.Join(t.TempDir(), "soviff.db"))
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
	dbPath := filepath.Join(t.TempDir(), "soviff.db")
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
	if _, err := s.SaveCheckpoint(model.Checkpoint{ID: "cp-1", ThreadID: "th-p", TurnID: "turn-1", Phase: "before", Ref: "refs/soviff/checkpoints/th-p/turn-1-before", Commit: "abc123"}); err != nil {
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

func TestListThreadsIncludesFinishedArchivedThreads(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, thread := range []model.Thread{
		{ID: "live", Repo: "/repo", Title: "Live"},
		{ID: "archived", Repo: "/repo", Title: "Archived"},
		{ID: "finished", Repo: "/repo", Title: "Finished"},
	} {
		if _, _, err := s.CreateThread(thread); err != nil {
			t.Fatal(err)
		}
	}
	for id, outcome := range map[string]string{"archived": "", "finished": "merged"} {
		if _, _, err := s.UpdateThread(id, func(thread *model.Thread) error {
			thread.Archived = true
			thread.Outcome = outcome
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
	visible, err := s.ListThreads("/repo", false)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, thread := range visible.Threads {
		got[thread.ID] = true
	}
	if !got["live"] || !got["finished"] || got["archived"] {
		t.Fatalf("default list did not include live and finished threads only: %+v", visible.Threads)
	}
	all, err := s.ListThreads("/repo", true)
	if err != nil {
		t.Fatal(err)
	}
	if len(all.Threads) != 3 {
		t.Fatalf("archive list returned %d threads, want 3", len(all.Threads))
	}
}

func TestListThreadsMarksBinaryCheckpointChanges(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	thread, _, err := s.CreateThread(model.Thread{ID: "binary", Repo: "/repo", Title: "Binary change"})
	if err != nil {
		t.Fatal(err)
	}
	turn, _, err := s.StartTurn(model.Turn{ID: "binary-turn", ThreadID: thread.ID}, model.Item{}, "codex", "gpt-5", model.TurnSettings{})
	if err != nil {
		t.Fatal(err)
	}
	checkpointTime := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	if _, err := s.SaveCheckpoint(model.Checkpoint{
		ID:        "older-checkpoint",
		ThreadID:  thread.ID,
		TurnID:    turn.ID,
		Phase:     "after",
		Ref:       "refs/soviff/older",
		Commit:    "older",
		Branch:    "feature/older",
		CreatedAt: checkpointTime,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveCheckpoint(model.Checkpoint{
		ID:        "binary-checkpoint",
		ThreadID:  thread.ID,
		TurnID:    turn.ID,
		Phase:     "after",
		Ref:       "refs/soviff/binary",
		Commit:    "checkpoint",
		Branch:    "feature/binary-change",
		CreatedAt: checkpointTime.Add(time.Minute),
		Files:     []model.File{{Path: "asset.png", Status: "M", Binary: true}},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CompleteTurn(thread.ID, turn.ID, "completed", model.ThreadCompleted, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	listed, err := s.ListThreads("/repo", false)
	if err != nil {
		t.Fatal(err)
	}
	if len(listed.Threads) != 1 || !listed.Threads[0].HasChanges || listed.Threads[0].Added != 0 || listed.Threads[0].Deleted != 0 || listed.Threads[0].LastCheckoutBranch != "feature/binary-change" {
		t.Fatalf("binary checkpoint changes were not preserved: %+v", listed.Threads)
	}
}

func TestWorktreeFinishMigrationKeepsExistingThread(t *testing.T) {
	path := filepath.Join(t.TempDir(), "threads.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	legacy := model.Thread{ID: "previous", Repo: "/project", Title: "Earlier task", Branch: "soviff/task-123456abcdef", Worktree: "/worktrees/previous", BaseCommit: "base"}
	if _, _, err := s.CreateThread(legacy); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"target_branch", "outcome", "finish_cleanup"} {
		if _, err := s.db.Exec("ALTER TABLE threads DROP COLUMN " + name); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	snap, err := s.GetThread(legacy.ID)
	if err != nil {
		t.Fatal(err)
	}
	got := snap.Thread
	if got.TargetBranch != "" || got.Outcome != "" || got.FinishCleanup != nil || got.Branch != legacy.Branch || got.Worktree != legacy.Worktree || got.BaseCommit != legacy.BaseCommit || got.Title != legacy.Title {
		t.Fatalf("migrated thread = %+v", got)
	}
}

func TestFinishedTurnClosesItemsLeftInProgress(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	th, _, err := s.CreateThread(model.Thread{ID: "thread", Repo: "/repo"})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		turn, status string
		want         model.ItemStatus
	}{
		{"dropped", "failed", model.ItemFailed},
		{"stopped", "stopped", model.ItemFailed},
		{"done", "completed", model.ItemCompleted},
	} {
		if _, _, err := s.StartTurn(model.Turn{ID: tc.turn, ThreadID: th.ID}, model.Item{}, "fake", "", model.TurnSettings{}); err != nil {
			t.Fatal(err)
		}
		if _, err := s.StartItem(th.ID, model.Item{ID: tc.turn + "-message", TurnID: tc.turn, Kind: model.ItemAssistantMessage, Payload: json.RawMessage(`{"text":"partial"}`)}); err != nil {
			t.Fatal(err)
		}
		events, err := s.CompleteTurn(th.ID, tc.turn, tc.status, model.ThreadStopped, model.Usage{})
		if err != nil {
			t.Fatal(err)
		}
		closed := false
		for _, ev := range events {
			if ev.Type == model.EventItemCompleted && ev.ItemID == tc.turn+"-message" {
				var it model.Item
				if json.Unmarshal(ev.Data, &it) != nil || it.Status != tc.want || string(it.Payload) != `{"text":"partial"}` {
					t.Fatalf("%s: unexpected item event %s", tc.turn, ev.Data)
				}
				closed = true
			}
		}
		if !closed {
			t.Fatalf("%s: no item.completed event for the open message", tc.turn)
		}
	}
	snapshot, err := s.GetThread(th.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range snapshot.Items {
		if it.Status == model.ItemInProgress {
			t.Fatalf("item %s is still in progress after its turn ended", it.ID)
		}
	}
}

func TestCurrentChatAccountFollowsSelectionUntilFirstLaunch(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "soviff.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	thread, _, err := s.CreateThread(model.Thread{ID: "chat", Repo: "/repo", Provider: "custom-agy"})
	if err != nil {
		t.Fatal(err)
	}
	read := func(active, expected string) {
		t.Helper()
		value, err := s.CurrentChatAccount(thread.ID, thread.Provider, "antigravity", active)
		if err != nil || value != expected {
			t.Fatalf("current chat account = %q, want %q (%v)", value, expected, err)
		}
	}
	read("first", "first")
	read("second", "second")
	if err := s.UpdateThreadRemoteID(thread.ID, "remote"); err != nil {
		t.Fatal(err)
	}
	read("second", "")
	if _, err := s.ChatAccount(thread.ID, "antigravity", "first"); err != nil {
		t.Fatal(err)
	}
	read("second", "first")
	if _, err := s.CurrentChatAccount(thread.ID, "another-provider", "antigravity", "second"); err == nil {
		t.Fatal("looked up account for a different provider")
	}
}

func TestEventTrimKeepsOtherThreads(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "soviff.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.MaxEventsPerThread = 3
	for _, id := range []string{"busy", "quiet"} {
		if _, _, err := s.CreateThread(model.Thread{ID: id, Repo: "/tmp/repo"}); err != nil {
			t.Fatal(err)
		}
	}
	for i := 1; i <= 6; i++ {
		if _, err := s.SetThreadStatus("busy", model.ThreadRunning); err != nil {
			t.Fatal(err)
		}
		busy, err := s.Replay(0, "busy", 100)
		if err != nil {
			t.Fatal(err)
		}
		if want := min(i+1, 3); len(busy) != want {
			t.Fatalf("after %d updates kept %d events, want %d", i, len(busy), want)
		}
	}
	quiet, err := s.Replay(0, "quiet", 100)
	if err != nil || len(quiet) != 1 {
		t.Fatalf("trimming touched another chat: %+v %v", quiet, err)
	}
}

func TestOpenHidesRetiredScratchpadProject(t *testing.T) {
	path := filepath.Join(t.TempDir(), "soviff.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec(`INSERT INTO projects(id,data) VALUES('scratchpad','{"id":"scratchpad","path":"/tmp/scratchpad","kind":"folder"}');
INSERT INTO workspaces(id,data) VALUES('scratchpad','{"id":"scratchpad","projectId":"scratchpad","path":"/tmp/scratchpad","kind":"folder"}')`); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if s, err = Open(path); err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	projects, err := s.Projects()
	if err != nil || len(projects) != 0 {
		t.Fatal(projects, err)
	}
	workspaces, err := s.Workspaces("")
	if err != nil || len(workspaces) != 0 {
		t.Fatal(workspaces, err)
	}
	if _, paths, err := s.CatalogPaths(); err != nil || len(paths) != 0 {
		t.Fatal(paths, err)
	}
}
