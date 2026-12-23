package api

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func queuedPrompts(t *testing.T, h *Harness, id string) string {
	t.Helper()
	snap, err := h.db.GetThreadState(id)
	if err != nil {
		t.Fatal(err)
	}
	var prompts []string
	for _, q := range snap.Queue {
		prompts = append(prompts, q.Prompt)
	}
	return strings.Join(prompts, ",")
}

func TestClaudeKeepsNarrowerAccessWhileBackgroundTaskRuns(t *testing.T) {
	log := filepath.Join(t.TempDir(), "prompts")
	script := `#!/bin/sh
[ "$1" = "--help" ] && exit 0
n=0
while IFS= read -r frame; do
  ` + claudeUUIDShell + `
  n=$((n+1))
  echo "$frame" >> "` + filepath.ToSlash(log) + `"
  if [ "$n" = 1 ]; then
    printf '%s\n' '{"type":"system","subtype":"init","session_id":"r"}'
    printf '%s\n' '{"type":"system","subtype":"task_started","task_id":"task-1","tool_use_id":"bash-1","task_type":"local_bash","is_backgrounded":true,"session_id":"r"}'
    printf '%s\n' '{"type":"assistant","session_id":"r","message":{"id":"m1","content":[{"type":"tool_use","id":"bash-1","name":"Bash","input":{"command":"npm run dev","run_in_background":true}}]}}'
    printf '%s\n' '{"type":"user","session_id":"r","message":{"content":[{"type":"tool_result","tool_use_id":"bash-1","content":"Command running in background with ID: task-1"}]}}'
  fi
  printf '{"type":"result","result":"ok","is_error":false,"session_id":"r","user_message_uuid":"%s","user_message_uuids":["%s"]}\n' "$uuid" "$uuid"
done
`
	h, d := claudeScriptHarness(t, script)
	started, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "claude", Prompt: "start", Settings: model.TurnSettings{Mode: "full-access"}})
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, h, started.Thread.ID)
	for _, tc := range []struct {
		prompt   string
		settings model.TurnSettings
		status   model.ThreadStatus
	}{
		{"asked", model.TurnSettings{Mode: "ask"}, model.ThreadFailed},
		{"planned", model.TurnSettings{Mode: "full-access", Plan: true}, model.ThreadFailed},
		{"trusted", model.TurnSettings{Mode: "full-access"}, model.ThreadCompleted},
	} {
		if _, err := h.SendThread(ThreadSendRequest{Repo: d, ID: started.Thread.ID, Prompt: tc.prompt, Settings: tc.settings}); err != nil {
			t.Fatal(err)
		}
		snap := waitThread(t, h, started.Thread.ID)
		sent, _ := os.ReadFile(log)
		if snap.Thread.Status != tc.status || strings.Contains(string(sent), tc.prompt) != (tc.status == model.ThreadCompleted) {
			t.Fatalf("%s: status=%s frames=%s", tc.prompt, snap.Thread.Status, sent)
		}
	}
}

func TestFileRulesAskWhenChangedFilesAreUnknown(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	h.adapters["fake"] = &rulesAdapter{decisions: map[string]string{}}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: testcli.Placeholder()}}}); err != nil {
		t.Fatal(err)
	}
	rules := []model.PermissionRule{{Tool: "Write", Pattern: ".env", Action: "deny", Scope: "all", Source: model.UserRule}}
	if _, err := (&API{Harness: h}).SetSettings(rawMessage(map[string]any{"permissions": map[string]any{"rules": rules}})); err != nil {
		t.Fatal(err)
	}
	thread := model.Thread{ID: "t", Repo: repo(t), Provider: "fake", Settings: model.TurnSettings{Mode: "full-access"}}
	if _, _, err := h.db.CreateThread(thread); err != nil {
		t.Fatal(err)
	}
	h.sinkFor("t").ApprovalRequested(model.Approval{ID: "unknown", Kind: "file_change", Tool: "Write", Status: "pending"})
	snap, err := h.GetThread("t")
	if err != nil || len(snap.Approvals) != 1 || snap.Approvals[0].Status != "pending" {
		t.Fatalf("%v %+v", err, snap.Approvals)
	}
}

func TestAlwaysAllowCoversEveryFile(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread := model.Thread{ID: "t", Repo: repo(t), Provider: "fake", Settings: model.TurnSettings{Mode: "ask"}}
	if _, _, err := h.db.CreateThread(thread); err != nil {
		t.Fatal(err)
	}
	request := func(id string, paths ...string) model.Approval {
		t.Helper()
		h.sinkFor("t").ApprovalRequested(model.Approval{ID: id, Kind: "file_change", Tool: "Write", Paths: paths, Status: "pending"})
		_, a, err := h.db.FindApprovalByID(id)
		if err != nil {
			t.Fatal(err)
		}
		return a
	}
	request("first", "a.go", "b.go")
	if _, err := h.RespondApproval("first", "always"); err != nil {
		t.Fatal(err)
	}
	if a := request("both", "b.go", "a.go"); a.Decision != "allow" {
		t.Fatalf("approved files asked again: %+v", a)
	}
	if a := request("extra", "a.go", "c.go"); a.Status != "pending" {
		t.Fatalf("a new file was allowed: %+v", a)
	}
}

func TestAccountSwitchContinuesRecentChatsWithTheirSettings(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	var mu sync.Mutex
	runs := map[string][]model.TurnSettings{}
	p := installScriptAgent(t, h, func(_ context.Context, cfg provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
		mu.Lock()
		defer mu.Unlock()
		runs[cfg.ThreadID] = append(runs[cfg.ThreadID], in.Settings)
		if len(runs[cfg.ThreadID]) == 1 {
			return errors.New("usage limit reached")
		}
		scriptReply(sink, in.TurnID, "ok")
		return nil
	})
	d := repo(t)
	settings := model.TurnSettings{Mode: "ask", Effort: "xhigh", ServiceTier: "fast"}
	limited := func(age time.Duration) string {
		t.Helper()
		started, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: p.ID, Prompt: "x", Settings: settings})
		if err != nil {
			t.Fatal(err)
		}
		waitThread(t, h, started.Thread.ID)
		if _, _, err := h.db.UpdateThread(started.Thread.ID, func(row *model.Thread) error {
			row.UsageLimitResetAt = time.Now().Add(-age).UTC().Format(time.RFC3339)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return started.Thread.ID
	}
	stale, recent := limited(72*time.Hour), limited(time.Hour)
	h.retriggerAccountRetries("fake")
	waitFor(t, "recent chat", func() bool { mu.Lock(); defer mu.Unlock(); return len(runs[recent]) == 2 })
	snap := waitThread(t, h, recent)
	old, err := h.GetThread(stale)
	if err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if runs[recent][1] != settings || snap.Thread.Settings != settings {
		t.Fatalf("settings changed: turn=%+v chat=%+v", runs[recent][1], snap.Thread.Settings)
	}
	if len(old.Turns) != 1 {
		t.Fatal("a chat limited days ago continued by itself")
	}
}

func TestQuitKeepsWorkerReportAndQueueOrder(t *testing.T) {
	dir := t.TempDir()
	h := NewHarness(&Store{Dir: dir})
	p := installScriptAgent(t, h, func(ctx context.Context, _ provider.SessionConfig, _ provider.TurnInput, _ provider.Sink) error {
		<-ctx.Done()
		return ctx.Err()
	})
	started, err := h.SendThread(ThreadSendRequest{Repo: repo(t), Provider: p.ID, Prompt: "x"})
	if err != nil {
		h.Close()
		t.Fatal(err)
	}
	id := started.Thread.ID
	for _, q := range []model.QueuedMessage{{ID: "a", Prompt: "mine"}, {ID: "b", Prompt: "report", FromOrchestration: true, FromSender: "orchestration"}} {
		q.ThreadID = id
		if _, err := h.db.EnqueueMessage(q); err != nil {
			t.Error(err)
		}
	}
	if err := h.UpdateChatQueue(id, "", "", []string{"b", "a"}); err != nil {
		t.Error(err)
	}
	h.Close()
	next := NewHarness(&Store{Dir: dir})
	defer next.Close()
	snap, err := next.db.GetThreadState(id)
	if err != nil {
		t.Fatal(err)
	}
	if got := queuedPrompts(t, next, id); got != "report,mine" || !snap.Queue[0].FromOrchestration || !snap.Thread.QueuePaused {
		t.Fatalf("queue after restart = %q %+v paused=%v", got, snap.Queue, snap.Thread.QueuePaused)
	}
}

func TestRetryQueuedKeepsWorkerOrigin(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	release := make(chan struct{})
	p := installScriptAgent(t, h, func(_ context.Context, _ provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
		<-release
		scriptReply(sink, in.TurnID, "ok")
		return nil
	})
	started, err := h.SendThread(ThreadSendRequest{Repo: repo(t), Provider: p.ID, Prompt: "x"})
	if err != nil {
		close(release)
		t.Fatal(err)
	}
	id := started.Thread.ID
	if _, err := h.db.EnqueueMessage(model.QueuedMessage{ID: "mail", ThreadID: id, Prompt: "report", FromOrchestration: true, FromSender: "orchestration"}); err != nil {
		t.Error(err)
	}
	if err := h.RetryQueued(id, "mail"); err != nil {
		t.Error(err)
	}
	snap, err := h.db.GetThreadState(id)
	if err != nil || !slices.ContainsFunc(snap.Queue, func(q model.QueuedMessage) bool {
		return q.Prompt == "report" && q.FromOrchestration && q.FromSender == "orchestration"
	}) {
		t.Errorf("%v %+v", err, snap.Queue)
	}
	close(release)
	waitFor(t, "queue", func() bool {
		snap, err := h.db.GetThreadState(id)
		return err == nil && len(snap.Queue) == 0 && snap.Thread.Status == model.ThreadCompleted
	})
}

func TestImportedChatTakesTitleFromFirstMessage(t *testing.T) {
	script := `#!/bin/sh
[ "$1" = "--help" ] && exit 0
while IFS= read -r frame; do
  ` + claudeUUIDShell + `
  printf '%s\n' '{"type":"system","subtype":"init","session_id":"r"}'
  printf '{"type":"result","result":"ok","is_error":false,"session_id":"r","user_message_uuid":"%s","user_message_uuids":["%s"]}\n' "$uuid" "$uuid"
done
`
	h, d := claudeScriptHarness(t, script)
	created, _, err := h.db.CreateThread(model.Thread{ID: "imported", Repo: resolveRealPath(d), Title: "Claude Chat", Provider: "claude", Status: model.ThreadIdle})
	if err != nil {
		t.Fatal(err)
	}
	send := func(prompt, want string) {
		t.Helper()
		if _, err := h.SendThread(ThreadSendRequest{Repo: d, ID: created.ID, Prompt: prompt, Settings: model.TurnSettings{Mode: "full-access"}}); err != nil {
			t.Fatal(err)
		}
		if snap := waitThread(t, h, created.ID); snap.Thread.Title != want {
			t.Fatalf("title %q, want %q", snap.Thread.Title, want)
		}
	}
	send("Check the review notes", "Check the review notes")
	if _, err := h.RenameThread(created.ID, "Claude Chat"); err != nil {
		t.Fatal(err)
	}
	send("Thanks", "Check the review notes")
	if _, err := h.RenameThread(created.ID, "Review"); err != nil {
		t.Fatal(err)
	}
	send("More", "Review")
}

func TestSendDoesNotWaitForTurnCheckpoint(t *testing.T) {
	script := `#!/bin/sh
[ "$1" = "--help" ] && exit 0
while IFS= read -r frame; do
  ` + claudeUUIDShell + `
  echo agent > written.txt
  printf '%s\n' '{"type":"system","subtype":"init","session_id":"r"}'
  printf '{"type":"result","result":"ok","is_error":false,"session_id":"r","user_message_uuid":"%s","user_message_uuids":["%s"]}\n' "$uuid" "$uuid"
done
`
	h, d := claudeScriptHarness(t, script)
	enableTestCheckpoints(t, h)
	if err := os.WriteFile(filepath.Join(d, ".gitattributes"), []byte("*.slow filter=slow\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(d, "input.slow"), []byte("input\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, d, "config", "filter.slow.clean", "sleep 2; cat")
	started := time.Now()
	sent, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "claude", Prompt: "start", Settings: model.TurnSettings{Mode: "full-access"}})
	if err != nil {
		t.Fatal(err)
	}
	if elapsed := time.Since(started); elapsed > 1500*time.Millisecond {
		t.Fatalf("send waited %s for the checkpoint", elapsed)
	}
	snap := waitThread(t, h, sent.Thread.ID)
	if len(snap.Checkpoints) != 2 || snap.Checkpoints[0].Phase != "before" {
		t.Fatalf("checkpoints %+v", snap.Checkpoints)
	}
	if files := run(t, d, "ls-tree", "--name-only", snap.Checkpoints[0].Ref); strings.Contains(files, "written.txt") || !strings.Contains(files, "input.slow") {
		t.Fatalf("checkpoint was not taken before the agent started: %s", files)
	}
}

func TestDeltasFlushAtOnceAndMergeBursts(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	t.Cleanup(h.Close)
	thread, _, err := h.db.CreateThread(model.Thread{ID: "deltas", Repo: t.TempDir(), Title: "Deltas", Provider: "codex", Status: model.ThreadRunning})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := h.db.StartTurn(model.Turn{ID: "turn", ThreadID: thread.ID}, model.Item{}, "codex", "gpt-5", model.TurnSettings{Mode: "auto"}); err != nil {
		t.Fatal(err)
	}
	sink := h.sinkFor(thread.ID)
	sink.ItemStarted(model.Item{ID: "answer", TurnID: "turn", Kind: model.ItemAssistantMessage, Status: model.ItemInProgress, Payload: []byte(`{"text":""}`)})
	text := func() string {
		item, err := h.db.GetItem(thread.ID, "answer")
		if err != nil {
			t.Fatal(err)
		}
		return string(item.Payload)
	}
	prompt := false
	for range 5 {
		time.Sleep(2 * deltaFlushInterval)
		before := text()
		started := time.Now()
		sink.ItemDelta("turn", "answer", "a")
		for text() == before {
			if time.Since(started) > 5*time.Second {
				t.Fatal("delta was not saved")
			}
			time.Sleep(time.Millisecond)
		}
		prompt = prompt || time.Since(started) < deltaFlushInterval*3/4
	}
	if !prompt {
		t.Fatal("a delta after a pause waits for the batch interval")
	}
	before := text()
	sink.ItemDelta("turn", "answer", "b")
	sink.ItemDelta("turn", "answer", "c")
	sink.deltaMu.Lock()
	waiting := len(sink.pending) == 1 && sink.pending[0].Delta == "bc"
	recent := time.Since(sink.flushed) < deltaFlushInterval
	sink.deltaMu.Unlock()
	if recent && !waiting {
		t.Fatal("a burst was not merged")
	}
	sink.flushDeltas()
	if text() == before {
		t.Fatal("burst was lost")
	}
}
