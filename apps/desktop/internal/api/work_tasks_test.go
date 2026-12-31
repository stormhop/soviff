package api

import (
	"context"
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
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

type taskAdapter struct {
	mu      sync.Mutex
	prompts []string
	configs []provider.SessionConfig
	work    func(provider.SessionConfig, provider.Sink, provider.TurnInput) error
}

func (a *taskAdapter) ID() string { return "task-test" }
func (a *taskAdapter) Capabilities(string) provider.Capabilities {
	return provider.Capabilities{Modes: []string{"auto"}, Rollback: true, Images: true}
}
func (a *taskAdapter) Open(_ context.Context, cfg provider.SessionConfig, sink provider.Sink) (provider.Session, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.configs = append(a.configs, cfg)
	return &taskSession{adapter: a, cfg: cfg, sink: sink}, nil
}
func (a *taskAdapter) sent() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return slices.Clone(a.prompts)
}

type taskSession struct {
	adapter *taskAdapter
	cfg     provider.SessionConfig
	sink    provider.Sink
}

func (s *taskSession) SendTurn(_ context.Context, in provider.TurnInput) error {
	s.adapter.mu.Lock()
	s.adapter.prompts = append(s.adapter.prompts, in.Prompt)
	work := s.adapter.work
	s.adapter.mu.Unlock()
	s.sink.RemoteID("task-remote")
	if work != nil {
		return work(s.cfg, s.sink, in)
	}
	return nil
}
func (s *taskSession) Rollback(context.Context, string) error          { return nil }
func (s *taskSession) Interrupt() error                                { return nil }
func (s *taskSession) RespondApproval(string, provider.Decision) error { return nil }
func (s *taskSession) Compact() error                                  { return nil }
func (s *taskSession) Close() error                                    { return nil }

type taskFixture struct {
	*testing.T
	api     *API
	h       *Harness
	adapter *taskAdapter
	billing model.Project
	orders  model.Project
}

func namedRepo(t *testing.T, parent, name string) string {
	t.Helper()
	path := filepath.Join(parent, name)
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	run(t, path, "init", "-b", "main")
	run(t, path, "config", "user.name", "Review Tests")
	run(t, path, "config", "user.email", "test@example.invalid")
	write(t, path, "service.go", "package "+name+"\n")
	run(t, path, "add", ".")
	run(t, path, "commit", "-m", "Initial")
	return path
}

func newTaskFixture(t *testing.T) *taskFixture {
	t.Helper()
	h := NewHarness(&Store{Dir: t.TempDir()})
	t.Cleanup(h.Close)
	f := &taskFixture{T: t, h: h, api: &API{Harness: h, Store: h.store}, adapter: &taskAdapter{}}
	enableTestCheckpoints(t, h)
	h.adapters["fake"] = f.adapter
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: testcli.Placeholder()}}}); err != nil {
		t.Fatal(err)
	}
	parent, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	f.billing = f.add(namedRepo(t, parent, "billing"))
	f.orders = f.add(namedRepo(t, parent, "orders"))
	return f
}

func (f *taskFixture) add(path string) model.Project {
	f.Helper()
	result, err := f.api.workspaceRoute("project/add", Request{Query: Query{Path: path}})
	if err != nil {
		f.Fatal(err)
	}
	return result.(model.Project)
}

func (f *taskFixture) request(prompt string) Request {
	return Request{Name: "Partial refunds", BranchName: "feature/", Prompt: prompt, Agent: AgentRequest{Provider: "fake"},
		Members: []taskMember{{ProjectID: f.billing.ID}, {ProjectID: f.orders.ID}}}
}

func (f *taskFixture) create(req Request) taskCreated {
	f.Helper()
	result, err := f.api.createTask(req)
	if err != nil {
		f.Fatal(err)
	}
	return result
}

func (f *taskFixture) members(id string) map[string]model.Workspace {
	f.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		rows, err := f.h.db.TaskWorkspaces(id)
		if err != nil {
			f.Fatal(err)
		}
		if !slices.ContainsFunc(rows, func(w model.Workspace) bool { return w.SetupState != "ready" && w.SetupState != "failed" }) {
			found := map[string]model.Workspace{}
			for _, w := range rows {
				p, _ := f.h.db.Project(w.ProjectID)
				found[p.DisplayName] = w
			}
			return found
		}
		time.Sleep(10 * time.Millisecond)
	}
	f.Fatal("worktrees were not created")
	return nil
}

func (f *taskFixture) finished(threadID string, turns int) ThreadSnapshot {
	f.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		snap, err := f.h.GetThread(threadID)
		if err != nil {
			f.Fatal(err)
		}
		f.h.mu.Lock()
		running := f.h.active[threadID] != nil
		f.h.mu.Unlock()
		if len(snap.Turns) >= turns && !running {
			if snap, err = f.h.GetThread(threadID); err != nil {
				f.Fatal(err)
			}
			return snap
		}
		time.Sleep(10 * time.Millisecond)
	}
	f.Fatal("the shared chat did not run")
	return ThreadSnapshot{}
}

func editBoth(cfg provider.SessionConfig, _ provider.Sink, _ provider.TurnInput) error {
	for _, name := range []string{"billing", "orders"} {
		if err := os.WriteFile(filepath.Join(cfg.Workspace, name, "service.go"), []byte("package "+name+"\n\nvar Refund = true\n"), 0o600); err != nil {
			return err
		}
	}
	return nil
}

func TestTaskCreatesWorktreesAndStartsSharedChat(t *testing.T) {
	f := newTaskFixture(t)
	f.adapter.work = editBoth
	run(t, f.orders.Path, "branch", "feature/partial-refunds")
	created := f.create(f.request("Add partial refunds"))
	if !created.Queued || created.Project.Task == nil || created.Project.Task.Branch != "feature/partial-refunds-2" {
		t.Fatalf("created %+v", created.Project.Task)
	}
	members := f.members(created.Project.ID)
	for _, name := range []string{"billing", "orders"} {
		w := members[name]
		if w.Branch != "feature/partial-refunds-2" || w.Path != filepath.Join(created.Project.Path, name) || w.TaskID != created.Project.ID {
			t.Fatalf("%s: %+v", name, w)
		}
	}
	snap := f.finished(created.Thread.ID, 1)
	prompts := f.adapter.sent()
	if len(prompts) != 1 || !strings.Contains(prompts[0], members["billing"].Path) || !strings.HasSuffix(prompts[0], "Add partial refunds") {
		t.Fatalf("prompts %q", prompts)
	}
	if len(snap.Queue) != 0 || snap.Thread.QueuePaused {
		t.Fatalf("queue %+v", snap.Queue)
	}
	changed := map[string]int{}
	for _, checkpoint := range snap.Checkpoints {
		if checkpoint.Phase == "after" {
			changed[checkpoint.WorkspaceID] = len(checkpoint.Files)
		}
	}
	if changed[members["billing"].ID] != 1 || changed[members["orders"].ID] != 1 {
		t.Fatalf("changes %v", changed)
	}
	files, err := f.api.editorDiff(t.Context(), members["orders"], "diff/files", Request{EntityID: "diff:turn:" + created.Thread.ID + ":1"})
	if err != nil || len(files.([]File)) != 1 {
		t.Fatalf("turn changes %v %v", files, err)
	}
	if run(t, f.billing.Path, "branch", "--show-current") != "main" {
		t.Fatal("the main folder changed")
	}
	if _, err := f.h.SendThread(ThreadSendRequest{ID: created.Thread.ID, Repo: created.Project.Path, Prompt: "Again"}); err != nil {
		t.Fatal(err)
	}
	f.finished(created.Thread.ID, 2)
	if prompts := f.adapter.sent(); prompts[1] != "Again" {
		t.Fatalf("repository context repeated: %q", prompts[1])
	}
}

func TestTaskUndoRestoresEveryRepository(t *testing.T) {
	f := newTaskFixture(t)
	f.adapter.work = editBoth
	created := f.create(f.request("Edit"))
	members := f.members(created.Project.ID)
	snap := f.finished(created.Thread.ID, 1)
	turn := snap.Turns[0].ID
	write(t, members["orders"].Path, "service.go", "package orders\n\nvar Mine = 1\n")
	if _, err := f.h.UndoTurn(created.Thread.ID, turn, turn); err == nil {
		t.Fatal("undo replaced a later edit")
	}
	if data, _ := os.ReadFile(filepath.Join(members["billing"].Path, "service.go")); !strings.Contains(string(data), "Refund") {
		t.Fatal("undo changed one repository after refusing another")
	}
	write(t, members["orders"].Path, "service.go", "package orders\n\nvar Refund = true\n")
	count, err := f.h.UndoTurn(created.Thread.ID, turn, turn)
	if err != nil || count != 2 {
		t.Fatalf("undo %d %v", count, err)
	}
	for _, w := range members {
		if status := run(t, w.Path, "status", "--porcelain"); status != "" {
			t.Fatalf("%s: %s", w.Path, status)
		}
	}
}

func TestTaskUndoRecoversAllRepositoriesAfterFailure(t *testing.T) {
	f := newTaskFixture(t)
	f.adapter.work = editBoth
	created := f.create(f.request("Edit"))
	members := f.members(created.Project.ID)
	turn := f.finished(created.Thread.ID, 1).Turns[0].ID
	calls := 0
	f.h.restoreTurnFiles = func(repo, ref string, paths []string) error {
		calls++
		if calls == 2 {
			return os.ErrPermission
		}
		return restoreCheckpointPaths(repo, ref, paths)
	}
	if _, err := f.h.UndoTurn(created.Thread.ID, turn, turn); err == nil {
		t.Fatal("expected a failure")
	}
	for _, w := range members {
		if data, _ := os.ReadFile(filepath.Join(w.Path, "service.go")); !strings.Contains(string(data), "Refund") {
			t.Fatalf("%s was not recovered", w.Path)
		}
	}
}

func TestTaskWaitsForEveryRepository(t *testing.T) {
	f := newTaskFixture(t)
	write(t, f.orders.Path, "soviff.yaml", "scripts: {setup: 'true'}\n")
	run(t, f.orders.Path, "add", ".")
	run(t, f.orders.Path, "commit", "-m", "Setup")
	created := f.create(f.request("Start later"))
	deadline := time.Now().Add(20 * time.Second)
	var waiting model.Workspace
	for waiting.SetupState != "needs-trust" {
		if time.Now().After(deadline) {
			t.Fatalf("state %q", waiting.SetupState)
		}
		rows, _ := f.h.db.TaskWorkspaces(created.Project.ID)
		for _, w := range rows {
			if w.ProjectID == f.orders.ID {
				waiting = w
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(100 * time.Millisecond)
	if len(f.adapter.sent()) != 0 {
		t.Fatal("the agent started before setup was approved")
	}
	trust := Request{ID: waiting.ID, Decision: "skip"}
	trust.Hash = waiting.SetupHash
	if _, err := f.h.creationRoute("project/hooks/trust", trust); err != nil {
		t.Fatal(err)
	}
	f.finished(created.Thread.ID, 1)
}

func TestTaskContinuesWithoutFailedRepository(t *testing.T) {
	f := newTaskFixture(t)
	hook := filepath.Join(f.orders.Path, ".git", "hooks", "post-checkout")
	testcli.Script(t, hook, "#!/bin/sh\nexit 1\n")
	created := f.create(f.request("Do it"))
	members := f.members(created.Project.ID)
	if members["orders"].SetupState != "failed" {
		t.Skip("this Git ignores the hook")
	}
	if _, err := f.h.SendThread(ThreadSendRequest{ID: created.Thread.ID, Repo: created.Project.Path, Prompt: "Now"}); err == nil {
		t.Fatal("sent without a repository")
	}
	if err := f.h.detachTaskMembers(t.Context(), Request{ID: created.Project.ID, IDs: []string{members["orders"].ID}}); err != nil {
		t.Fatal(err)
	}
	f.finished(created.Thread.ID, 1)
	if len(f.members(created.Project.ID)) != 1 {
		t.Fatal("the failed repository is still in the task")
	}
	if branches := run(t, f.orders.Path, "branch", "--format=%(refname:short)"); branches != "main" || !directoryUnavailable(members["orders"].Path) {
		t.Fatalf("a partial worktree was left: %q", branches)
	}
}

func TestTaskRetriesFailedRepository(t *testing.T) {
	f := newTaskFixture(t)
	hook := filepath.Join(f.orders.Path, ".git", "hooks", "post-checkout")
	hook = testcli.Script(t, hook, "#!/bin/sh\nexit 1\n")
	created := f.create(f.request("Do it"))
	failed := f.members(created.Project.ID)["orders"]
	if failed.SetupState != "failed" {
		t.Skip("this Git ignores the hook")
	}
	if err := os.Remove(hook); err != nil {
		t.Fatal(err)
	}
	if _, err := f.h.creationRoute("workspace/setup/retry", Request{ID: failed.ID}); err != nil {
		t.Fatal(err)
	}
	f.finished(created.Thread.ID, 1)
}

func TestTaskValidatesRepositories(t *testing.T) {
	f := newTaskFixture(t)
	one := f.request("x")
	one.Members = one.Members[:1]
	twice := f.request("x")
	twice.Members[1] = twice.Members[0]
	empty := f.request("")
	empty.Name = ""
	for name, req := range map[string]Request{"one": one, "twice": twice, "empty": empty} {
		if _, err := f.api.createTask(req); err == nil {
			t.Fatalf("%s was accepted", name)
		}
	}
	invalid := f.request("x")
	invalid.BranchName = "bad..name"
	if _, err := f.api.createTask(invalid); err == nil {
		t.Fatal("invalid branch was accepted")
	}
	if projects, _ := f.h.db.Projects(); len(projects) != 2 {
		t.Fatalf("a rejected task was saved: %d", len(projects))
	}
	if entries, _ := os.ReadDir(filepath.Join(f.h.store.Dir, "tasks")); len(entries) != 0 {
		t.Fatal("a rejected task left a folder")
	}
}

func TestTaskAttachesExistingWorktreeAndAddsRepository(t *testing.T) {
	f := newTaskFixture(t)
	ready, err := f.h.newWorkspace(f.billing, Request{Name: "old-work"}, false)
	if err != nil {
		t.Fatal(err)
	}
	awaitSetup(t, f.h, ready.ID, "ready")
	req := f.request("Continue")
	req.Members[0] = taskMember{WorkspaceID: ready.ID}
	created := f.create(req)
	f.finished(created.Thread.ID, 1)
	link := filepath.Join(created.Project.Path, "billing")
	if target, err := os.Readlink(link); err != nil || target != ready.Path {
		t.Fatalf("link %q %v", target, err)
	}
	f.adapter.mu.Lock()
	folders := f.adapter.configs[0].Folders
	f.adapter.mu.Unlock()
	if len(folders) != 2 {
		t.Fatalf("folders %+v", folders)
	}
	paths, err := f.h.taskPaths(created.Project.Path, "billing/ser")
	if err != nil || !slices.Equal(paths, []string{"billing/service.go"}) {
		t.Fatalf("paths %v %v", paths, err)
	}
	other := f.add(namedRepo(t, filepath.Dir(f.orders.Path), "gateway"))
	if _, err := f.h.addTaskMembers(Request{ID: created.Project.ID, Members: []taskMember{{ProjectID: other.ID}}}); err != nil {
		t.Fatal(err)
	}
	members := f.members(created.Project.ID)
	if len(members) != 3 || members["gateway"].Branch != created.Project.Task.Branch {
		t.Fatalf("members %+v", members)
	}
	if _, err := f.h.addTaskMembers(Request{ID: created.Project.ID, Members: []taskMember{{ProjectID: other.ID}}}); err == nil {
		t.Fatal("the repository was added twice")
	}
	if _, err := f.h.SendThread(ThreadSendRequest{ID: created.Thread.ID, Repo: created.Project.Path, Prompt: "More"}); err != nil {
		t.Fatal(err)
	}
	f.finished(created.Thread.ID, 2)
	if prompts := f.adapter.sent(); !strings.Contains(prompts[1], members["gateway"].Path) {
		t.Fatalf("the agent was not told about the new repository: %q", prompts[1])
	}
}

func TestTaskDeletionKeepsWorktreesAndCanBeUndone(t *testing.T) {
	f := newTaskFixture(t)
	created := f.create(f.request("Go"))
	members := f.members(created.Project.ID)
	f.finished(created.Thread.ID, 1)
	if _, err := f.h.deleteTask(t.Context(), Request{ID: created.Project.ID}); err != nil {
		t.Fatal(err)
	}
	for _, w := range members {
		row, err := f.h.db.Workspace(w.ID)
		if err != nil || row.TaskID != "" || directoryUnavailable(row.Path) {
			t.Fatalf("worktree %+v %v", row, err)
		}
	}
	if _, err := f.h.db.Project(created.Project.ID); err == nil {
		t.Fatal("the task is still listed")
	}
	ids := []string{members["billing"].ID, members["orders"].ID}
	if _, err := f.h.restoreTask(Request{ID: created.Project.ID, IDs: ids}); err != nil {
		t.Fatal(err)
	}
	if len(f.members(created.Project.ID)) != 2 {
		t.Fatal("repositories were not restored")
	}
	if _, err := f.h.SendThread(ThreadSendRequest{ID: created.Thread.ID, Repo: created.Project.Path, Prompt: "Back"}); err != nil {
		t.Fatal(err)
	}
	f.finished(created.Thread.ID, 2)
	if _, err := f.h.deleteTask(t.Context(), Request{ID: created.Project.ID}); err != nil {
		t.Fatal(err)
	}
	f.h.loadTasks()
	if _, err := f.h.db.GetThread(created.Thread.ID); err == nil {
		t.Fatal("the shared chat of a deleted task is still stored")
	}
}

func TestTaskDeletionRemovesWorktreesAndBranches(t *testing.T) {
	f := newTaskFixture(t)
	created := f.create(f.request("Go"))
	members := f.members(created.Project.ID)
	f.finished(created.Thread.ID, 1)
	write(t, members["billing"].Path, "new.go", "package billing\n")
	ids := []string{members["billing"].ID, members["orders"].ID}
	plan, err := f.h.removalPlan(t.Context(), Request{IDs: ids}, false)
	if err != nil {
		t.Fatal(err)
	}
	req := Request{ID: created.Project.ID, IDs: ids, LossToken: plan.Token, BranchAction: "drop"}
	write(t, members["orders"].Path, "late.go", "package orders\n")
	if _, err := f.h.deleteTask(t.Context(), req); err == nil {
		t.Fatal("deleted files that were not shown")
	}
	plan, _ = f.h.removalPlan(t.Context(), Request{IDs: ids}, false)
	req.LossToken, req.ForceRemoval = plan.Token, true
	if _, err := f.h.deleteTask(t.Context(), req); err != nil {
		t.Fatal(err)
	}
	for _, p := range []model.Project{f.billing, f.orders} {
		if branches := run(t, p.Path, "branch", "--format=%(refname:short)"); branches != "main" {
			t.Fatalf("branches %q", branches)
		}
	}
	if !directoryUnavailable(created.Project.Path) {
		t.Fatal("the task folder is still there")
	}
}

func (f *taskFixture) commit(w model.Workspace, name string) string {
	f.Helper()
	write(f.T, w.Path, name, "package x\n")
	run(f.T, w.Path, "add", ".")
	run(f.T, w.Path, "commit", "-m", name)
	return run(f.T, w.Path, "rev-parse", "HEAD")
}

func TestOpenLocallyAndReturn(t *testing.T) {
	f := newTaskFixture(t)
	created := f.create(f.request("Go"))
	members := f.members(created.Project.ID)
	f.finished(created.Thread.ID, 1)
	billing, orders := members["billing"], members["orders"]
	first := f.commit(billing, "a.go")
	f.commit(orders, "b.go")
	ids := []string{billing.ID, orders.ID}
	write(t, f.orders.Path, "service.go", "package orders // mine\n")
	if _, err := f.api.openLocally(ids); errorCode(err) != "main_folder_changed" {
		t.Fatalf("expected a refusal, got %v", err)
	}
	if run(t, f.billing.Path, "branch", "--show-current") != "main" {
		t.Fatal("one folder was switched before the check finished")
	}
	run(t, f.orders.Path, "checkout", "--", ".")
	write(t, f.orders.Path, "notes.txt", "untracked")
	if _, err := f.api.openLocally(ids); err != nil {
		t.Fatal(err)
	}
	if run(t, f.billing.Path, "rev-parse", "HEAD") != first {
		t.Fatal("the main folder is on another commit")
	}
	second := f.commit(billing, "c.go")
	if _, err := f.api.openLocally([]string{billing.ID}); err != nil {
		t.Fatal(err)
	}
	p, _ := f.h.db.Project(f.billing.ID)
	if p.LocalCheckout == nil || p.LocalCheckout.Commit != second || p.LocalCheckout.PreviousBranch != "main" {
		t.Fatalf("local checkout %+v", p.LocalCheckout)
	}
	write(t, f.billing.Path, "service.go", "package billing // edited\n")
	if _, err := f.api.returnLocally([]string{f.billing.ID, f.orders.ID}); errorCode(err) != "main_folder_changed" {
		t.Fatalf("expected a refusal, got %v", err)
	}
	if run(t, f.orders.Path, "branch", "--show-current") != "" {
		t.Fatal("one folder returned before the check finished")
	}
	run(t, f.billing.Path, "commit", "-am", "In the main folder")
	if _, err := f.api.returnLocally([]string{f.billing.ID}); errorCode(err) != "main_folder_commits" {
		t.Fatalf("expected a refusal, got %v", err)
	}
	run(t, f.billing.Path, "switch", "-c", "rescued")
	if _, err := f.h.scanWorkspaces(f.billing.ID, ""); err != nil {
		t.Fatal(err)
	}
	if p, _ := f.h.db.Project(f.billing.ID); p.LocalCheckout != nil {
		t.Fatal("the folder left the commit, but the mark stayed")
	}
	if _, err := f.api.returnLocally([]string{f.orders.ID}); err != nil {
		t.Fatal(err)
	}
	if run(t, f.orders.Path, "branch", "--show-current") != "main" {
		t.Fatal("the previous branch was not restored")
	}
}

func TestDeleteWorktreeBranchChoices(t *testing.T) {
	f := newTaskFixture(t)
	make := func(name string) model.Workspace {
		w, err := f.h.newWorkspace(f.billing, Request{Name: name}, false)
		if err != nil {
			t.Fatal(err)
		}
		return awaitSetup(t, f.h, w.ID, "ready")
	}
	remove := func(w model.Workspace, action string) error {
		plan, err := f.h.removalPlan(t.Context(), Request{IDs: []string{w.ID}}, false)
		if err != nil {
			t.Fatal(err)
		}
		_, err = f.h.removalRequest(t.Context(), "workspace/delete", Request{IDs: []string{w.ID}, LossToken: plan.Token, BranchAction: action})
		return err
	}
	kept := make("kept")
	if err := remove(kept, "keep"); err != nil {
		t.Fatal(err)
	}
	if _, err := branchHead(f.billing.Path, kept.Branch); err != nil {
		t.Fatal("the branch was removed")
	}
	dropped := make("dropped")
	f.commit(dropped, "d.go")
	if err := remove(dropped, "drop"); err != nil {
		t.Fatal(err)
	}
	if _, err := branchHead(f.billing.Path, dropped.Branch); err == nil {
		t.Fatal("the branch was kept")
	}
	taken := make("taken")
	thread, err := f.h.CreateThread(ThreadCreateRequest{WorkspaceID: taken.ID, Title: "Work", Provider: "fake"})
	if err != nil {
		t.Fatal(err)
	}
	f.commit(taken, "t.go")
	if _, err := f.api.openLocally([]string{taken.ID}); err != nil {
		t.Fatal(err)
	}
	if err := remove(taken, "take"); err != nil {
		t.Fatal(err)
	}
	if run(t, f.billing.Path, "branch", "--show-current") != taken.Branch {
		t.Fatal("the branch is not open in the main folder")
	}
	snap, err := f.h.GetThread(thread.ID)
	if err != nil || snap.Thread.Archived || snap.Thread.WorkspacePath != f.billing.Path {
		t.Fatalf("chat %+v %v", snap.Thread, err)
	}
	if p, _ := f.h.db.Project(f.billing.ID); p.LocalCheckout != nil {
		t.Fatal("the folder is still marked as temporary")
	}
	if _, err := f.h.SendThread(ThreadSendRequest{ID: thread.ID, Repo: f.billing.Path, Prompt: "Go on"}); err != nil {
		t.Fatal(err)
	}
	f.finished(thread.ID, 1)
}

func TestSharedChatHonorsProjectRules(t *testing.T) {
	base := t.TempDir()
	task := filepath.Join(base, "tasks", "refunds")
	billing := filepath.Join(task, "billing")
	orders := filepath.Join(task, "orders")
	roots := []permissionRoot{{task, task}, {billing, filepath.Join(base, "src", "billing")}, {orders, filepath.Join(base, "src", "orders")}}
	settings := model.PermissionSettings{Rules: []model.PermissionRule{
		{Source: model.UserRule, Action: "deny", Tool: "Edit", Pattern: "config/secret.yaml", Scope: "project", Project: filepath.Join(base, "src", "billing")},
		{Source: model.UserRule, Action: "deny", Tool: "Bash", Pattern: "make deploy", Scope: "project", Project: filepath.Join(base, "src", "orders")},
	}}
	for path, want := range map[string]bool{
		filepath.Join(billing, "config", "secret.yaml"): true,
		"billing/config/secret.yaml":                    true,
		filepath.Join(orders, "config", "secret.yaml"):  false,
	} {
		if _, blocked := blockedInRoots(settings, "claude", roots, "", []string{path}); blocked != want {
			t.Fatalf("%s: blocked %v", path, blocked)
		}
	}
	if _, blocked := blockedInRoots(settings, "claude", roots, "make deploy", nil); !blocked {
		t.Fatal("a command rule was ignored")
	}
	rule := settings.Rules[0].InFolder(billing)
	if rule.Pattern != filepath.ToSlash(filepath.Join(billing, "config", "secret.yaml")) {
		t.Fatalf("pattern %q", rule.Pattern)
	}
}

func TestSharedChatLocksRepositories(t *testing.T) {
	f := newTaskFixture(t)
	release := make(chan struct{})
	f.adapter.work = func(provider.SessionConfig, provider.Sink, provider.TurnInput) error { <-release; return nil }
	created := f.create(f.request("Wait"))
	members := f.members(created.Project.ID)
	deadline := time.Now().Add(20 * time.Second)
	for len(f.adapter.sent()) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := f.api.beginGitWrite(members["orders"].Path); err == nil {
		t.Error("Git started while the shared chat was editing")
	}
	if _, err := f.h.deleteTask(t.Context(), Request{ID: created.Project.ID}); err == nil {
		t.Error("the task was deleted while its chat was running")
	}
	close(release)
	f.finished(created.Thread.ID, 1)
	unlock, err := f.api.beginGitWrite(members["orders"].Path)
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	if _, err := f.h.SendThread(ThreadSendRequest{ID: created.Thread.ID, Repo: created.Project.Path, Prompt: "Now"}); err == nil {
		t.Fatal("the shared chat started during a Git operation")
	}
}

func TestConnectRepositoryByLink(t *testing.T) {
	f := newTaskFixture(t)
	source := namedRepo(t, t.TempDir(), "gateway")
	link := "file://" + filepath.ToSlash(source)
	value, err := f.api.connectTaskRepository(t.Context(), Request{Text: link})
	if err != nil {
		t.Fatal(err)
	}
	p := value.(model.Project)
	if p.Path != filepath.Join(filepath.Dir(f.billing.Path), "gateway") {
		t.Fatalf("cloned to %s", p.Path)
	}
	again, err := f.api.connectTaskRepository(t.Context(), Request{Text: link})
	if err != nil || again.(model.Project).ID != p.ID {
		t.Fatalf("connected twice: %v", err)
	}
	if _, err := f.api.connectTaskRepository(t.Context(), Request{Text: "file:///missing/absent.git"}); err == nil {
		t.Fatal("cloned a missing repository")
	}
	entries, _ := os.ReadDir(filepath.Dir(f.billing.Path))
	if len(entries) != 3 {
		t.Fatalf("left files: %v", entries)
	}
	namedRepo(t, filepath.Dir(f.billing.Path), "nearby")
	list, err := f.api.taskRepositories(t.Context(), Request{})
	if err != nil || len(list.Nearby) != 1 || list.Nearby[0].Name != "nearby" {
		t.Fatalf("nearby %+v %v", list, err)
	}
}

func TestRemoteIdentity(t *testing.T) {
	for raw, want := range map[string]string{
		"git@gitlab.acme.test:pay/billing.git":             "gitlab.acme.test/pay/billing",
		"https://gitlab.acme.test/pay/billing/-/tree/main": "gitlab.acme.test/pay/billing",
		"ssh://git@gitlab.acme.test/pay/billing.git":       "gitlab.acme.test/pay/billing",
		"https://github.com/Stormhop/Soviff":               "github.com/stormhop/soviff",
		"--upload-pack=touch /tmp/x":                       "",
		"ext::sh -c touch":                                 "",
		"https://gitlab.acme.test/":                        "",
	} {
		got, _, err := remoteIdentity(raw)
		if got != want || (err == nil) != (want != "") {
			t.Fatalf("%q: %q %v", raw, got, err)
		}
	}
}

func TestNewWorktreeIgnoresTemporaryCommit(t *testing.T) {
	base, err := workspaces.WorktreeBase(model.Project{LocalCheckout: &model.LocalCheckout{PreviousBranch: "develop"}}, model.Workspace{}, func(args ...string) (string, error) {
		if args[0] == "branch" {
			return "", nil
		}
		return "", os.ErrNotExist
	})
	if err != nil || base != "develop" {
		t.Fatalf("base %q %v", base, err)
	}
}

func releaseRemote(t *testing.T, repo string) string {
	t.Helper()
	remote := filepath.Join(t.TempDir(), filepath.Base(repo)+".git")
	run(t, repo, "clone", "--bare", repo, remote)
	run(t, repo, "remote", "add", "origin", remote)
	run(t, repo, "checkout", "-b", "18.0.x/release")
	write(t, repo, "release.go", "package release\n")
	run(t, repo, "add", ".")
	run(t, repo, "commit", "-m", "Release")
	run(t, repo, "push", "origin", "18.0.x/release")
	run(t, repo, "checkout", "main")
	return remote
}

func TestTaskStartsFromReleaseBranches(t *testing.T) {
	f := newTaskFixture(t)
	releaseRemote(t, f.billing.Path)
	releaseRemote(t, f.orders.Path)
	run(t, f.billing.Path, "branch", "-D", "18.0.x/release")
	run(t, f.orders.Path, "update-ref", "-d", "refs/remotes/origin/18.0.x/release")
	run(t, f.orders.Path, "checkout", "18.0.x/release")
	write(t, f.orders.Path, "hotfix.go", "package hotfix\n")
	run(t, f.orders.Path, "add", ".")
	run(t, f.orders.Path, "commit", "-m", "Hotfix")
	run(t, f.orders.Path, "push", "origin", "18.0.x/release")
	hotfix := strings.TrimSpace(run(t, f.orders.Path, "rev-parse", "HEAD"))
	run(t, f.orders.Path, "checkout", "main")
	run(t, f.orders.Path, "branch", "-f", "18.0.x/release", "18.0.x/release~1")

	list, err := f.h.taskBranches(t.Context(), Request{ProjectID: f.orders.ID, Refresh: true})
	if err != nil || list.Error != "" || list.Default != "main" || !slices.Contains(list.Branches, "18.0.x/release") || slices.Contains(list.Branches, "HEAD") {
		t.Fatalf("branches %+v %v", list, err)
	}
	req := f.request("")
	req.Name, req.BranchName = "", "18.0.x/EFA-111111"
	for i := range req.Members {
		req.Members[i].BaseRef = "18.0.x/release"
	}
	req.Members[1].BranchName = "18.0.x/EFA-111111-orders"
	created := f.create(req)
	if created.Queued || created.Project.DisplayName != "EFA-111111" || created.Project.Task.BaseRef != "18.0.x/release" || created.Project.Task.Branch != "18.0.x/EFA-111111" {
		t.Fatalf("created %+v %+v", created, created.Project.Task)
	}
	members := f.members(created.Project.ID)
	if w := members["billing"]; w.SetupState != "ready" || w.Branch != "18.0.x/EFA-111111" || w.BaseRef != "origin/18.0.x/release" {
		t.Fatalf("billing %+v", w)
	}
	if w := members["orders"]; w.Branch != "18.0.x/EFA-111111-orders" || w.Head != hotfix {
		t.Fatalf("orders started from a stale branch: %+v", w)
	}
	if len(f.adapter.sent()) != 0 {
		t.Fatal("the agent started without a message")
	}
	if _, err := f.h.SendThread(ThreadSendRequest{ID: created.Thread.ID, Repo: created.Project.Path, Prompt: "Now fix it"}); err != nil {
		t.Fatal(err)
	}
	f.finished(created.Thread.ID, 1)
}

func TestTaskPlanReportsEveryRepository(t *testing.T) {
	f := newTaskFixture(t)
	run(t, f.billing.Path, "branch", "18.0.x/release")
	run(t, f.billing.Path, "branch", "18.0.x/EFA-7")
	req := f.request("EFA-111111 fix refunds")
	req.Name, req.BranchName = "", ""
	for i := range req.Members {
		req.Members[i].BaseRef = "18.0.x/release"
	}
	plan, err := f.h.previewTask(req)
	if err != nil || len(plan.Members) != 2 || plan.Branch != "18.0.x/EFA-111111" {
		t.Fatalf("plan %+v %v", plan, err)
	}
	if plan.Members[0].Error != "" || plan.Members[1].Error != "This repository has no such branch" {
		t.Fatalf("members %+v", plan.Members)
	}
	if _, err := f.api.createTask(req); err == nil || !strings.HasPrefix(err.Error(), "orders: ") {
		t.Fatalf("created without a base branch: %v", err)
	}
	req.Members[1].BaseRef = ""
	for branch, want := range map[string]string{
		"18.0.x/EFA-7":     "This branch name is already taken",
		"18.0.x/release/x": "This branch name is already taken",
		"18.0.x/EFA-8":     "",
	} {
		req.BranchName = branch
		if plan, err = f.h.previewTask(req); err != nil || plan.Members[0].Error != want || plan.Members[1].Error != "" {
			t.Fatalf("%s: %+v %v", branch, plan.Members, err)
		}
	}
	if projects, _ := f.h.db.Projects(); len(projects) != 2 {
		t.Fatalf("a rejected task was saved: %d", len(projects))
	}
}

func TestAddedRepositoryUsesChosenBase(t *testing.T) {
	f := newTaskFixture(t)
	created := f.create(f.request("Go"))
	f.finished(created.Thread.ID, 1)
	other := f.add(namedRepo(t, filepath.Dir(f.orders.Path), "gateway"))
	run(t, other.Path, "branch", "18.0.x/release")
	req := Request{ID: created.Project.ID, Members: []taskMember{{ProjectID: other.ID, BaseRef: "18.0.x/release"}}}
	plan, err := f.h.previewTask(req)
	if err != nil || len(plan.Members) != 1 || plan.Members[0].Branch != created.Project.Task.Branch {
		t.Fatalf("plan %+v %v", plan, err)
	}
	if _, err := f.h.addTaskMembers(req); err != nil {
		t.Fatal(err)
	}
	if w := f.members(created.Project.ID)["gateway"]; w.BaseRef != "18.0.x/release" || w.Branch != created.Project.Task.Branch {
		t.Fatalf("gateway %+v", w)
	}
}

func TestTaskStatusCountsWhatIsNotPushed(t *testing.T) {
	f := newTaskFixture(t)
	releaseRemote(t, f.billing.Path)
	created := f.create(f.request("Go"))
	f.finished(created.Thread.ID, 1)
	members := f.members(created.Project.ID)
	billing, orders := members["billing"], members["orders"]
	read := func() (taskMemberStatus, taskMemberStatus) {
		status, err := f.h.taskStatus(t.Context(), []string{billing.ID, orders.ID, "missing"})
		if err != nil || len(status) != 2 {
			t.Fatalf("status %+v %v", status, err)
		}
		return status[billing.ID], status[orders.ID]
	}
	if a, b := read(); a != (taskMemberStatus{}) || b != (taskMemberStatus{}) {
		t.Fatalf("untouched: %+v %+v", a, b)
	}
	write(t, billing.Path, "new.go", "package billing\n")
	write(t, orders.Path, "service.go", "package orders // changed\n")
	run(t, billing.Path, "add", ".")
	run(t, billing.Path, "commit", "-m", "New")
	if a, b := read(); a != (taskMemberStatus{Commits: 1}) || b != (taskMemberStatus{Files: 1}) {
		t.Fatalf("changed: %+v %+v", a, b)
	}
	run(t, billing.Path, "push", "-u", "origin", "HEAD")
	if a, _ := read(); a != (taskMemberStatus{Pushed: true}) {
		t.Fatalf("pushed: %+v", a)
	}
}
