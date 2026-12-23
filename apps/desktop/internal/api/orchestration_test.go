package api

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

type mailTurn struct {
	thread, prompt string
	finish         chan error
}
type mailAgent struct {
	provider.FakeAdapter
	turns chan mailTurn
}
type mailSession struct {
	*archiveRaceSession
	agent  *mailAgent
	thread string
}

func (a *mailAgent) Open(_ context.Context, cfg provider.SessionConfig, _ provider.Sink) (provider.Session, error) {
	return &mailSession{agent: a, thread: cfg.ThreadID}, nil
}
func (s *mailSession) SendTurn(ctx context.Context, in provider.TurnInput) error {
	turn := mailTurn{s.thread, in.Prompt, make(chan error, 1)}
	select {
	case s.agent.turns <- turn:
	case <-ctx.Done():
		return ctx.Err()
	}
	select {
	case e := <-turn.finish:
		return e
	case <-ctx.Done():
		return ctx.Err()
	}
}
func (s *mailSession) Close() error { return nil }

func TestOrchestrationMailboxAdmissionAndProcessExit(t *testing.T) {
	testcli.SetHome(t, t.TempDir())
	h, project := stageFourFixture(t)
	a := API{Harness: h, Store: h.store}
	if _, err := a.SetSettings(json.RawMessage(`{"orchestrationEnabled":true,"retry":false}`)); err != nil {
		t.Fatal(err)
	}
	fake := &mailAgent{turns: make(chan mailTurn, 8)}
	h.adapters["fake"] = fake
	if e := h.Configure(AgentRequest{Providers: []Provider{{ID: "test", Name: "Test", Kind: "fake", Binary: testcli.Placeholder()}}}); e != nil {
		t.Fatal(e)
	}
	if e := h.StartRuntime(); e != nil {
		t.Fatal(e)
	}
	ws, e := h.db.Workspaces(project.ID)
	if e != nil {
		t.Fatal(e)
	}
	owner, e := h.CreateThread(ThreadCreateRequest{WorkspaceID: ws[0].ID, Title: "Coordinator", Provider: "test"})
	if e != nil {
		t.Fatal(e)
	}
	call := func(who, cmd string, f orchestration.Flags) any {
		t.Helper()
		r, _, err := h.orchestration.Run(t.Context(), who, "orchestration."+cmd, f)
		if err != nil {
			t.Fatalf("%s: %v", cmd, err)
		}
		return r
	}
	turn := func(id, contains string) mailTurn {
		t.Helper()
		select {
		case v := <-fake.turns:
			if v.thread != id || !strings.Contains(v.prompt, contains) {
				t.Fatalf("expected %s %q, got %+v", id, contains, v)
			}
			return v
		case <-time.After(5 * time.Second):
			t.Fatal("turn timed out: " + contains)
			return mailTurn{}
		}
	}
	call(owner.ID, "run-create", orchestration.Flags{"objective": "Mailbox"})
	worker := call(owner.ID, "worker-start", orchestration.Flags{"agent": "test", "worktree": "current", "spec": "Inspect changes"}).(orchestration.Record)
	id := worker["threadId"].(string)
	dispatch := worker["dispatchId"].(string)
	start := turn(id, "Inspect changes")
	call(owner.ID, "send", orchestration.Flags{"to": "dispatch:" + dispatch, "subject": "Queued update", "body": "First"})
	snap, e := h.GetThread(id)
	if e != nil || len(snap.Queue) != 1 {
		t.Fatal(snap.Queue, e)
	}
	start.finish <- nil
	turn(id, "Queued update")
	call(owner.ID, "send", orchestration.Flags{"to": "dispatch:" + dispatch, "body": "Urgent", "interrupt": "true"})
	interrupted := turn(id, "Urgent")
	interrupted.finish <- nil
	waitThread(t, h, id)
	turn(owner.ID, "without sending worker_done").finish <- nil
	waitThread(t, h, owner.ID)
	call(id, "ask", orchestration.Flags{"question": "Continue?"})
	wake := turn(owner.ID, "Continue?")
	if _, e = h.SendThread(ThreadSendRequest{ID: owner.ID, Repo: project.Path, Prompt: "A queued user turn"}); e != nil {
		t.Fatal(e)
	}
	wake.finish <- nil
	turn(owner.ID, "A queued user turn").finish <- nil
	waitThread(t, h, owner.ID)
	long := strings.Repeat("x", 70000)
	call(owner.ID, "send", orchestration.Flags{"to": "dispatch:" + dispatch, "body": long})
	pointer := turn(id, "soviff orchestration check --run")
	if strings.Contains(pointer.prompt, long) {
		t.Fatal("Oversized mail injected into transcript")
	}
	inbox := call(id, "check", orchestration.Flags{}).([]orchestration.Record)
	if len(inbox) == 0 || inbox[len(inbox)-1]["body"] != long {
		t.Fatal("Missing full mail")
	}
	pointer.finish <- errors.New("fake process exited")
	turn(owner.ID, "exited: fake process exited").finish <- nil
	history := call(owner.ID, "inbox", orchestration.Flags{}).([]orchestration.Record)
	if history[0]["stopReason"] != "exited" {
		t.Fatal(history)
	}
}

func TestRuntimeWorktreeCommands(t *testing.T) {
	testcli.SetHome(t, t.TempDir())
	h, project := stageFourFixture(t)
	if e := h.StartRuntime(); e != nil {
		t.Fatal(e)
	}
	call := func(cmd string, f orchestration.Flags) orchestration.Receipt {
		f["cwd"] = project.Path
		return orchestration.Call(t.Context(), h.runtime.Load().Path, "", "worktree."+cmd, f)
	}
	ws, e := h.db.Workspaces(project.ID)
	if e != nil {
		t.Fatal(e)
	}
	for _, cmd := range []string{"current", "list", "ps", "show"} {
		r := call(cmd, orchestration.Flags{})
		if !r.OK {
			t.Fatal(cmd, r)
		}
	}
	created := call("create", orchestration.Flags{"name": "Release proof", "parent": "current", "setup": "skip"})
	if !created.OK {
		t.Fatal(created.Error)
	}
	id := created.Result.(map[string]any)["id"].(string)
	w := awaitSetup(t, h, id, "ready")
	if w.ParentID != ws[0].ID || w.CreationSource != "orchestration" {
		t.Fatal(w)
	}
	updated := call("set", orchestration.Flags{"worktree": id, "workspace-status": "in-review", "comment": "Reviewed"})
	if !updated.OK {
		t.Fatal(updated.Error)
	}
	w, e = h.db.Workspace(id)
	if e != nil || w.Comment != "Reviewed" || w.WorkspaceStatus != "in-review" {
		t.Fatal(w, e)
	}
	write(t, w.Path, "local.txt", "local changes")
	if r := call("rm", orchestration.Flags{"worktree": id}); r.OK {
		t.Fatal("Unconfirmed local changes removed")
	}
	if r := call("rm", orchestration.Flags{"worktree": id, "force": "true"}); !r.OK {
		t.Fatal(r.Error)
	}
	if _, e = h.db.Workspace(id); e == nil {
		t.Fatal("Workspace remains after removal")
	}
}

func TestLatestWorkerAction(t *testing.T) {
	mustJSON := func(v any) json.RawMessage {
		t.Helper()
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}

	empty := model.ThreadSnapshot{
		Turns: []model.Turn{{ID: "t1"}},
		Items: []model.Item{
			{ID: "i1", TurnID: "t1", Kind: model.ItemUserMessage, Status: model.ItemCompleted, Payload: mustJSON(model.MessagePayload{Text: "Run tests"})},
			{ID: "i2", TurnID: "t1", Kind: model.ItemReasoning, Status: model.ItemInProgress, Payload: mustJSON(model.ReasoningPayload{Text: "thinking"})},
		},
	}
	if got := latestWorkerAction(empty); got != nil {
		t.Fatalf("expected nil action when provider reported no tool action, got %+v", got)
	}

	editedThenTests := model.ThreadSnapshot{
		Turns: []model.Turn{{ID: "t1"}},
		Items: []model.Item{
			{ID: "i1", TurnID: "t1", Kind: model.ItemFileChange, Status: model.ItemCompleted, Payload: mustJSON(model.FileChangePayload{
				Changes: []model.FileChangeEntry{{Path: "internal/app.go", Kind: "update"}},
			})},
			{ID: "i2", TurnID: "t1", Kind: model.ItemCommand, Status: model.ItemInProgress, Payload: mustJSON(model.CommandPayload{
				Command: "go test ./...",
			})},
		},
	}
	got := latestWorkerAction(editedThenTests)
	if got == nil || got.Kind != "command" || got.Target != "go test ./..." || !got.Active {
		t.Fatalf("unexpected latest action: %+v", got)
	}

	newTurnNoAction := model.ThreadSnapshot{
		Turns: []model.Turn{{ID: "t1"}, {ID: "t2"}},
		Items: []model.Item{
			{ID: "i1", TurnID: "t1", Kind: model.ItemFileChange, Status: model.ItemCompleted, Payload: mustJSON(model.FileChangePayload{
				Changes: []model.FileChangeEntry{{Path: "old.go", Kind: "update"}},
			})},
			{ID: "i2", TurnID: "t2", Kind: model.ItemUserMessage, Status: model.ItemCompleted, Payload: mustJSON(model.MessagePayload{Text: "Next step"})},
		},
	}
	if got := latestWorkerAction(newTurnNoAction); got != nil {
		t.Fatalf("expected nil action in fresh turn with no actions, got %+v", got)
	}

	fileChangeOnly := model.ThreadSnapshot{
		Turns: []model.Turn{{ID: "t1"}},
		Items: []model.Item{
			{ID: "i1", TurnID: "t1", Kind: model.ItemFileChange, Status: model.ItemCompleted, Payload: mustJSON(model.FileChangePayload{
				Changes: []model.FileChangeEntry{{Path: "src/main.ts", Kind: "update"}},
			})},
		},
	}
	got = latestWorkerAction(fileChangeOnly)
	if got == nil || got.Kind != "file_change" || got.Target != "src/main.ts" || got.Active {
		t.Fatalf("unexpected file change action: %+v", got)
	}
}

func TestOrchestrationWorkersIncludesStageAndAction(t *testing.T) {
	testcli.SetHome(t, t.TempDir())
	h, project := stageFourFixture(t)
	a := API{Harness: h, Store: h.store}
	if _, err := a.SetSettings(json.RawMessage(`{"orchestrationEnabled":true,"retry":false}`)); err != nil {
		t.Fatal(err)
	}
	fake := &mailAgent{turns: make(chan mailTurn, 8)}
	h.adapters["fake"] = fake
	if e := h.Configure(AgentRequest{Providers: []Provider{{ID: "test", Name: "Test", Kind: "fake", Binary: testcli.Placeholder()}}}); e != nil {
		t.Fatal(e)
	}
	if e := h.StartRuntime(); e != nil {
		t.Fatal(e)
	}
	ws, e := h.db.Workspaces(project.ID)
	if e != nil {
		t.Fatal(e)
	}
	owner, e := h.CreateThread(ThreadCreateRequest{WorkspaceID: ws[0].ID, Title: "Coordinator", Provider: "test"})
	if e != nil {
		t.Fatal(e)
	}
	if _, _, err := h.orchestration.Run(t.Context(), owner.ID, "orchestration.run-create", orchestration.Flags{"objective": "Verify"}); err != nil {
		t.Fatal(err)
	}
	started, _, err := h.orchestration.Run(t.Context(), owner.ID, "orchestration.worker-start", orchestration.Flags{
		"agent":      "test",
		"worktree":   "current",
		"task-title": "Implement fix",
		"spec":       "Edit file and run tests",
		"stage":      "Implementation",
	})
	if err != nil {
		t.Fatal(err)
	}
	workerThreadID := started.(orchestration.Record)["threadId"].(string)
	turn := <-fake.turns
	defer func() { turn.finish <- nil }()

	res, err := h.orchestrationUI("orchestration/workers", Request{ThreadID: owner.ID})
	if err != nil {
		t.Fatal(err)
	}
	rows := res.([]orchestration.Record)
	if len(rows) != 1 {
		t.Fatalf("expected 1 worker, got %d", len(rows))
	}
	if rows[0]["stage"] != "Implementation" {
		t.Fatalf("expected stage Implementation, got %v", rows[0]["stage"])
	}
	if _, ok := rows[0]["currentAction"]; ok {
		t.Fatalf("expected no currentAction before provider reports one, got %v", rows[0]["currentAction"])
	}

	snap, err := h.db.GetThread(workerThreadID)
	if err != nil || len(snap.Turns) == 0 {
		t.Fatal(snap, err)
	}
	turnID := snap.Turns[len(snap.Turns)-1].ID
	fcPayload, _ := json.Marshal(model.FileChangePayload{Changes: []model.FileChangeEntry{{Path: "app.go", Kind: "update"}}})
	if _, err := h.db.RecordCompletedItem(workerThreadID, model.Item{
		ID:      "act_fc",
		TurnID:  turnID,
		Kind:    model.ItemFileChange,
		Status:  model.ItemCompleted,
		Payload: fcPayload,
	}); err != nil {
		t.Fatal(err)
	}
	cmdPayload, _ := json.Marshal(model.CommandPayload{Command: "go test ./..."})
	if _, err := h.db.StartItem(workerThreadID, model.Item{
		ID:      "act_cmd",
		TurnID:  turnID,
		Kind:    model.ItemCommand,
		Status:  model.ItemInProgress,
		Payload: cmdPayload,
	}); err != nil {
		t.Fatal(err)
	}

	res, err = h.orchestrationUI("orchestration/workers", Request{ThreadID: owner.ID})
	if err != nil {
		t.Fatal(err)
	}
	rows = res.([]orchestration.Record)
	action, ok := rows[0]["currentAction"].(*workerAction)
	if !ok || action == nil || action.Kind != "command" || action.Target != "go test ./..." || !action.Active {
		t.Fatalf("expected active command action, got %#v", rows[0]["currentAction"])
	}
}
