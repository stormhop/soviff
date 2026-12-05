package api

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/orchestration"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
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
	t.Setenv("HOME", t.TempDir())
	h, project := stageFourFixture(t)
	a := API{Harness: h, Store: h.store}
	if _, err := a.SetSettings(json.RawMessage(`{"orchestrationEnabled":true,"retry":false}`)); err != nil {
		t.Fatal(err)
	}
	fake := &mailAgent{turns: make(chan mailTurn, 8)}
	h.adapters["fake"] = fake
	if e := h.Configure(AgentRequest{Providers: []Provider{{ID: "test", Name: "Test", Kind: "fake", Binary: "/bin/sh"}}}); e != nil {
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
	pointer := turn(id, "hunklo orchestration check --run")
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
	t.Setenv("HOME", t.TempDir())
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
