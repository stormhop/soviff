package api

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestAutoDeniedPermissionPublishesMatchedRule(t *testing.T) {
	store, err := dbstore.Open(filepath.Join(t.TempDir(), "soviff.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	h := &Harness{db: store, pool: provider.NewPool(time.Minute)}
	thread := model.Thread{ID: "thread", Repo: t.TempDir(), Provider: "codex", Status: model.ThreadIdle}
	if _, _, err := store.CreateThread(thread); err != nil {
		t.Fatal(err)
	}
	if _, _, err := store.StartTurn(model.Turn{ID: "turn", ThreadID: thread.ID}, model.Item{}, thread.Provider, "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	settings := model.DefaultAppSettings()
	settings.Permissions.DisallowedTools = []string{"Bash"}
	raw, err := json.Marshal(settings)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SetSetting(appSettingsKey, string(raw)); err != nil {
		t.Fatal(err)
	}
	sub, unsubscribe := store.Hub().Subscribe(16)
	defer unsubscribe()
	(&threadSink{h: h, threadID: thread.ID}).ApprovalRequested(model.Approval{
		ID:       "approval",
		ThreadID: thread.ID,
		TurnID:   "turn",
		Tool:     "Bash",
		Command:  "rm -rf build",
		Kind:     "command",
		Summary:  "Run command",
		Status:   "pending",
	})
	var requested *model.Approval
	deadline := time.After(2 * time.Second)
	for requested == nil {
		select {
		case event := <-sub:
			if event.Type != model.EventApprovalRequested {
				continue
			}
			var approval model.Approval
			if err := json.Unmarshal(event.Data, &approval); err != nil {
				t.Fatal(err)
			}
			requested = &approval
		case <-deadline:
			t.Fatal("approval event was not published")
		}
	}
	if requested.AutoDecision != "deny" || requested.Rule == nil || requested.Rule.Source != "disallowedTools" {
		t.Fatalf("auto-deny event did not include its matched rule: %+v", requested)
	}
	var resolved *model.Approval
	deadline = time.After(2 * time.Second)
	for resolved == nil {
		select {
		case event := <-sub:
			if event.Type != model.EventApprovalResolved {
				continue
			}
			var approval model.Approval
			if err := json.Unmarshal(event.Data, &approval); err != nil {
				t.Fatal(err)
			}
			resolved = &approval
		case <-deadline:
			t.Fatal("resolved approval event was not published")
		}
	}
	if resolved.AutoDecision != "deny" || resolved.Rule == nil || resolved.Rule.Source != "disallowedTools" {
		t.Fatalf("resolved event did not preserve the matched rule: %+v", resolved)
	}
	snapshot, err := store.GetThread(thread.ID)
	if err != nil || len(snapshot.Approvals) != 1 || snapshot.Approvals[0].Decision != "deny" || snapshot.Approvals[0].AutoDecision != "deny" || snapshot.Approvals[0].Rule == nil || snapshot.Approvals[0].Rule.Source != "disallowedTools" {
		t.Fatalf("approval was not automatically denied: %+v %v", snapshot.Approvals, err)
	}
}

func TestAlwaysApprovalPersistsOnlyExactPendingTarget(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread := model.Thread{ID: "thread", Repo: filepath.Join(t.TempDir(), "repo"), Provider: "codex", Status: model.ThreadIdle}
	if _, _, err := h.db.CreateThread(thread); err != nil {
		t.Fatal(err)
	}
	if _, err := h.db.RequestApproval(model.Approval{ID: "approval", ThreadID: thread.ID, Tool: "Bash", Command: "echo *", Kind: "command", Status: "pending"}); err != nil {
		t.Fatal(err)
	}
	resolved, err := h.RespondApproval("approval", "always")
	if err != nil {
		t.Fatal(err)
	}
	if resolved.Rule == nil || resolved.Rule.Source != "always" || resolved.Rule.Pattern != "echo *" {
		t.Fatalf("resolved Always approval omitted its exact rule: %+v", resolved)
	}
	settings := h.currentAppSettings()
	if got := settings.Permissions.Decision("codex", "Bash", "echo *", thread.Repo); got != "allow" {
		t.Fatalf("exact command did not match persisted rule: %q", got)
	}
	if got := settings.Permissions.Decision("codex", "Bash", "echo a", thread.Repo); got != "" {
		t.Fatalf("wildcard in a literal Always target was expanded: %q", got)
	}
	if _, err := h.RespondApproval("approval", "always"); err == nil {
		t.Fatal("resolved approval was accepted a second time")
	}
	secondThread := model.Thread{ID: "thread-two", Repo: thread.Repo, Provider: "codex", Status: model.ThreadIdle}
	if _, _, err := h.db.CreateThread(secondThread); err != nil {
		t.Fatal(err)
	}
	(&threadSink{h: h, threadID: secondThread.ID}).ApprovalRequested(model.Approval{ID: "approval-two", ThreadID: secondThread.ID, Tool: "Bash", Command: "echo *", Kind: "command", Status: "pending"})
	autoResolved, err := h.db.GetThread(secondThread.ID)
	if err != nil || len(autoResolved.Approvals) != 1 || autoResolved.Approvals[0].Decision != "allow" || autoResolved.Approvals[0].Rule == nil || autoResolved.Approvals[0].Rule.Source != "always" {
		t.Fatalf("exact rule did not auto-resolve the second thread approval: %+v %v", autoResolved.Approvals, err)
	}
	if _, err := h.db.RequestApproval(model.Approval{ID: "broad", ThreadID: thread.ID, Tool: "permissions", Kind: "permissions", Status: "pending"}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.RespondApproval("broad", "always"); err == nil {
		t.Fatal("Always accepted an approval without a specific target")
	}
	snapshot, err := h.db.GetThread(thread.ID)
	if err != nil || len(snapshot.Approvals) != 2 || snapshot.Approvals[1].Status != "pending" {
		t.Fatalf("broad Always request was changed: %+v %v", snapshot.Approvals, err)
	}
}

type questionAgent struct {
	provider.FakeAdapter
	session *questionSession
}

type questionSession struct {
	provider.Session
	received []provider.TurnInput
	err      error
}

func (a questionAgent) Open(context.Context, provider.SessionConfig, provider.Sink) (provider.Session, error) {
	return a.session, nil
}
func (s *questionSession) Steer(_ context.Context, input provider.TurnInput) error {
	s.received = append(s.received, input)
	return s.err
}
func (s *questionSession) Close() error { return nil }

func TestAsyncQuestionAnswerTargetsActiveTurnAndSurvivesDeliveryFailure(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, _, err := h.db.CreateThread(model.Thread{ID: "worker", Repo: t.TempDir(), Provider: "codex"})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err = h.db.StartTurn(model.Turn{ID: "turn", ThreadID: thread.ID}, model.Item{}, thread.Provider, "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	session := &questionSession{err: errors.New("steer failed")}
	if _, err = h.pool.Acquire(t.Context(), thread.ID, &questionAgent{session: session}, provider.SessionConfig{}, nil); err != nil {
		t.Fatal(err)
	}
	sink := &threadSink{h: h, threadID: thread.ID}
	q := model.Approval{ID: "async", Kind: "question", Tool: model.AsyncQuestionTool, PersonOnly: true, TurnID: "turn", Questions: []model.StructuredQuestion{
		{ID: "change", Question: "Change tests?", Options: []model.ApprovalOption{{ID: "yes", Label: "Yes"}}},
		{ID: "scope", Question: "Which?", FreeText: true},
	}}
	sink.ApprovalRequested(q)
	sink.ApprovalRequested(q)
	check := func(status model.ThreadStatus, pending bool) {
		t.Helper()
		thread, a, err := h.db.FindApprovalByID(q.ID)
		if err != nil || thread.Status != status || (a.Status == "pending") != pending || len(a.Questions) != 2 {
			t.Fatal(thread.Status, a, err)
		}
	}
	check(model.ThreadRunning, true)
	sink.ApprovalRequested(model.Approval{ID: "cmd", TurnID: "turn", Kind: "command", Tool: "Bash"})
	check(model.ThreadWaitingApproval, true)
	if _, _, err := h.db.ResolveApproval("cmd", "deny"); err != nil {
		t.Fatal(err)
	}
	check(model.ThreadRunning, true)
	answers := []model.QuestionAnswer{{QuestionID: "scope", Other: "Only one"}, {QuestionID: "change", OptionIDs: []string{"yes"}}}
	answer := func(by string) error {
		_, err := h.RespondApprovalWithDetails(q.ID, "answer", "", answers, by)
		return err
	}
	if answer("coordinator") == nil || len(session.received) > 0 {
		t.Fatal("coordinator answered")
	}
	if err := answer("user"); !errors.Is(err, session.err) {
		t.Fatal(err)
	}
	check(model.ThreadRunning, true)
	session.err = nil
	if err := answer("user"); err != nil {
		t.Fatal(err)
	}
	check(model.ThreadRunning, false)
	if answer("user") == nil || len(session.received) != 2 {
		t.Fatal("duplicate delivery")
	}
	if got := session.received[1]; got.TurnID != "turn" || got.Prompt != "Question: Change tests?\nAnswer: Yes\n\nQuestion: Which?\nAnswer: Only one" {
		t.Fatal(got)
	}
	q.ID = "skip"
	sink.ApprovalRequested(q)
	if _, err = h.CancelApproval(q.ID); err != nil || len(session.received) != 2 {
		t.Fatal(err, session.received)
	}
	check(model.ThreadRunning, false)
	q.ID = "late"
	sink.ApprovalRequested(q)
	if _, err = h.db.CompleteTurn(thread.ID, "turn", "completed", model.ThreadCompleted, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	check(model.ThreadCompleted, false)
	if answer("user") == nil || len(session.received) != 2 {
		t.Fatal("late answer delivered")
	}
}

func TestApprovalNotificationForPendingRequest(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, _, err := h.DB().CreateThread(model.Thread{ID: "notify", Repo: "/repo", Provider: "fixture"})
	if err != nil {
		t.Fatal(err)
	}
	var notified []string
	h.OnNotify = func(id, kind string) {
		if id == thread.ID {
			notified = append(notified, kind)
		}
	}
	(&threadSink{h: h, threadID: thread.ID}).ApprovalRequested(model.Approval{ID: "manual", Tool: "Write", Kind: "file_change", Paths: []string{"test.txt"}})
	if len(notified) != 1 || notified[0] != "approval" {
		t.Fatalf("manual request did not dispatch an approval notification: %v", notified)
	}
}
