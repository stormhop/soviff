package api

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

type teamProbe struct {
	*mailAgent
	opened chan provider.SessionConfig
}

func (a *teamProbe) Open(ctx context.Context, cfg provider.SessionConfig, sink provider.Sink) (provider.Session, error) {
	a.opened <- cfg
	return a.mailAgent.Open(ctx, cfg, sink)
}

type testTeam struct {
	*testing.T
	*Harness
	api     *API
	ws      model.Workspace
	project model.Project
	probe   *teamProbe
	team    model.Team
}

func fixtureTeam(t *testing.T, review bool) *testTeam {
	t.Helper()
	testcli.SetHome(t, t.TempDir())
	h, p := stageFourFixture(t)
	api := &API{Harness: h, Store: h.store}
	ws, e := h.db.Workspaces(p.ID)
	if e != nil || len(ws) == 0 {
		t.Fatal(e)
	}
	f := &testTeam{T: t, Harness: h, api: api, ws: ws[0], project: p, probe: &teamProbe{&mailAgent{turns: make(chan mailTurn, 32)}, make(chan provider.SessionConfig, 32)}}
	h.adapters["fake"] = f.probe
	f.check(h.Configure(AgentRequest{Providers: []Provider{
		{ID: "neon", Name: "Coordinator", Kind: "fake", Binary: testcli.Placeholder()},
		{ID: "astra", Name: "Worker", Kind: "fake", Binary: testcli.Placeholder()},
		{ID: "reviewer", Name: "Reviewer", Kind: "fake", Binary: testcli.Placeholder()},
	}}))
	f.check(h.StartRuntime())
	f.team = model.Team{ID: "dev", Name: "Development", MaxParallel: 1, Coordinator: model.TeamRole{Provider: "neon", Model: "gemini-4-neon", Effort: "high"}, Implementation: model.TeamRole{Provider: "astra", Model: "gpt-6.3-astra", Effort: "high"}}
	if review {
		f.team.Review = &model.TeamRole{Provider: "reviewer", Model: "review-model", Effort: "medium"}
	}
	cfg, e := f.patch(0, []model.Team{f.team}, "dev")
	f.check(e)
	f.team = cfg.Teams[0]
	return f
}
func (f *testTeam) check(err error) {
	f.Helper()
	if err != nil {
		f.Fatal(err)
	}
}
func (f *testTeam) patch(version int, teams []model.Team, def string) (AppSettings, error) {
	data, err := json.Marshal(map[string]any{"teamsVersion": version, "teams": teams, "defaultTeamId": def, "orchestrationEnabled": true, "retry": false, "workersInheritPermissions": true, "checkpoints": map[string]bool{"enabled": false}})
	f.check(err)
	return f.api.SetSettings(data)
}
func (f *testTeam) request(id string) ThreadSendRequest {
	return ThreadSendRequest{ID: id, Repo: f.project.Path, WorkspaceID: f.ws.ID, TeamID: f.team.ID, TeamVersion: f.team.Version, Prompt: "Export Markdown", Settings: TurnSettings{Mode: "ask"}}
}
func (f *testTeam) opened(providerID, modelID string) provider.SessionConfig {
	f.Helper()
	select {
	case c := <-f.probe.opened:
		if c.ProviderID != providerID || c.Model != modelID || c.PermissionMode != "ask" {
			f.Fatalf("got %s %s %s", c.ProviderID, c.Model, c.PermissionMode)
		}
		return c
	case <-time.After(5 * time.Second):
		f.Fatal("session did not start")
	}
	return provider.SessionConfig{}
}
func (f *testTeam) turn(id, part string) mailTurn {
	f.Helper()
	select {
	case v := <-f.probe.turns:
		if (id != "" && v.thread != id) || !strings.Contains(v.prompt, part) {
			f.Fatalf("expected %q %q, got %q %q", id, part, v.thread, v.prompt)
		}
		return v
	case <-time.After(8 * time.Second):
		if id != "" {
			if snap, e := f.GetThread(id); e == nil {
				for _, v := range snap.Items {
					f.Log(v.Kind, string(v.Payload))
				}
			}
		}
		f.Fatal("missing turn " + part)
	}
	return mailTurn{}
}
func (f *testTeam) finish(v mailTurn) ThreadSnapshot {
	f.Helper()
	v.finish <- nil
	return waitThread(f.T, f.Harness, v.thread)
}
func (f *testTeam) start(id string) string {
	f.Helper()
	snap, e := f.SendThread(f.request(id))
	f.check(e)
	if snap.Thread.Team == nil || snap.Thread.TeamRole != "coordinator" || snap.Thread.Provider != "neon" || snap.Thread.WorkspaceID != f.ws.ID || snap.Thread.Settings.Effort != "high" {
		f.Fatal(snap.Thread)
	}
	f.opened("neon", "gemini-4-neon")
	v := f.turn(snap.Thread.ID, "--role implementation")
	run := f.orchestration.CurrentTeamRun(snap.Thread.ID)
	if !strings.Contains(v.prompt, "--deps") || !strings.Contains(v.prompt, "--task ") || strings.Contains(v.prompt, "<run_id>") || strings.Contains(v.prompt, "run-create") {
		f.Fatal(v.prompt)
	}
	if run == "" || !strings.Contains(v.prompt, run) || !strings.Contains(v.prompt, "Export Markdown") {
		f.Fatal(v.prompt)
	}
	result := f.finish(v)
	if len(result.Items) < 1 || strings.Contains(string(result.Items[0].Payload), "worker-start") || !strings.Contains(string(result.Items[0].Payload), "Export Markdown") {
		f.Fatal(result.Items)
	}
	return snap.Thread.ID
}
func (f *testTeam) call(who, method string, flags orchestration.Flags) orchestration.Record {
	f.Helper()
	r, _, e := f.orchestration.Run(f.Context(), who, "orchestration."+method, flags)
	f.check(e)
	return r.(orchestration.Record)
}

func TestTeamSettingsAndChatSnapshots(t *testing.T) {
	f := fixtureTeam(t, false)
	t1, e := f.CreateThread(ThreadCreateRequest{Provider: "astra", WorkspaceID: f.ws.ID})
	f.check(e)
	id := f.start(t1.ID)
	if id != t1.ID {
		t.Fatal("duplicate chat")
	}
	if _, e = f.SendThread(f.request(id)); e == nil {
		t.Fatal("bound a second time")
	}
	if _, e = f.patch(0, []model.Team{f.team}, "dev"); e == nil {
		t.Fatal("stale editor")
	}
	copied := f.team
	copied.Name = " development "
	copied.ID = "other"
	copied.Version = 0
	if _, e = f.patch(1, []model.Team{f.team, copied}, "dev"); e == nil {
		t.Fatal("duplicate name")
	}
	newer := f.team
	newer.Implementation.Model = "new-model"
	cfg, e := f.patch(1, []model.Team{newer}, "dev")
	f.check(e)
	if cfg.Teams[0].Version <= f.team.Version {
		t.Fatal(cfg.Teams)
	}
	if _, e = f.SendThread(f.request("")); e == nil {
		t.Fatal("stale selection")
	}
	cfg, e = f.patch(cfg.TeamsVersion, []model.Team{}, "dev")
	f.check(e)
	if cfg.DefaultTeamID != "" {
		t.Fatal(cfg.DefaultTeamID)
	}
	snap, e := f.GetThread(id)
	f.check(e)
	if snap.Thread.Team == nil || snap.Thread.Team.Implementation.Model != "gpt-6.3-astra" {
		t.Fatal("lost original assignment")
	}
	bad := "other"
	if _, e = f.SendThread(ThreadSendRequest{Repo: f.project.Path, ID: id, Prompt: "another", Model: &bad}); e == nil {
		t.Fatal("model changed")
	}
	if _, e = f.SendThread(ThreadSendRequest{Repo: f.project.Path, ID: id, Prompt: "another"}); e != nil {
		t.Fatal(e)
	}
	f.finish(f.turn(id, "another"))
}
func TestTeamAtomicHomeAndWorkerRouting(t *testing.T) {
	f := fixtureTeam(t, false)
	id := f.start("")
	run := f.orchestration.CurrentTeamRun(id)
	for _, flags := range []orchestration.Flags{{"agent": "neon"}, {"model": "wrong"}, {"effort": "xhigh"}, {"role": "review"}} {
		flags["spec"] = "conflict"
		if _, _, e := f.orchestration.Run(t.Context(), id, "orchestration.worker-start", flags); e == nil {
			t.Fatal("conflicting assignment accepted", flags)
		}
	}
	resp := f.call(id, "worker-start", orchestration.Flags{"spec": "Implement Markdown", "run": run, "role": "implementation"})
	workerID := resp["threadId"].(string)
	config := f.opened("astra", "gpt-6.3-astra")
	f.check(config.ConfirmModel("gpt-6.3-astra"))
	v := f.turn(workerID, "Implement Markdown")
	got, e := f.GetThread(workerID)
	f.check(e)
	if got.Thread.TeamParentID != id || got.Thread.TeamRole != "implementation" || got.Thread.Settings.Effort != "high" || config.Workspace != f.ws.Path {
		t.Fatal(got.Thread)
	}
	if strings.Contains(v.prompt, "You coordinate a Soviff team") {
		t.Fatal("nested coordination instructions")
	}
	f.call(workerID, "send", orchestration.Flags{"type": "worker_done", "outcome": "succeeded", "to": "coordinator", "subject": "ready", "body": "Markdown completed", "task-id": resp["taskId"].(string), "dispatch-id": resp["dispatchId"].(string)})
	f.finish(v)
	wake := f.turn(id, "Markdown completed")
	if f.orchestration.CurrentTeamRun(id) != run {
		t.Fatal("mail created a new run")
	}
	f.finish(wake)
	rows, e := f.orchestrationUI("orchestration/workers", Request{ThreadID: id})
	f.check(e)
	r := rows.([]orchestration.Record)
	if len(r) != 1 || r[0]["confirmedModel"] != "gpt-6.3-astra" || r[0]["role"] != "implementation" {
		t.Fatal(r)
	}
}
func TestTeamAdmissionFailureLeavesNoChat(t *testing.T) {
	f := fixtureTeam(t, false)
	_, e := f.api.SetSettings(json.RawMessage(`{"disabledAgents":["astra"]}`))
	f.check(e)
	if _, e = f.SendThread(f.request("")); e == nil {
		t.Fatal("disabled agent accepted")
	}
	list, e := f.db.ListThreads(f.project.Path, false)
	f.check(e)
	if len(list.Threads) != 0 {
		t.Fatal("orphan chat")
	}
}

func (f *testTeam) report(dispatch orchestration.Record, verdict, body string) error {
	f.Helper()
	flags := orchestration.Flags{"type": "worker_done", "outcome": "succeeded", "to": "coordinator", "subject": "finished", "body": body, "task-id": dispatch["taskId"].(string), "dispatch-id": dispatch["dispatchId"].(string)}
	if verdict != "" {
		flags["verdict"] = verdict
	}
	_, _, err := f.orchestration.Run(f.Context(), dispatch["threadId"].(string), "orchestration.send", flags)
	return err
}
func (f *testTeam) noWake(owner string) {
	f.Helper()
	snap, e := f.GetThread(owner)
	f.check(e)
	if len(snap.Turns) != 1 || len(snap.Queue) != 0 {
		f.Fatalf("unexpected coordinator turn: %v, %v", snap.Turns, snap.Queue)
	}
}
func (f *testTeam) dispatch(owner, worker string) orchestration.Record {
	f.Helper()
	rows, e := f.orchestration.Workers(owner)
	f.check(e)
	for i := len(rows) - 1; i >= 0; i-- {
		row := rows[i]
		if row["threadId"] == worker && row["status"] == "running" {
			row["dispatchId"] = row["id"]
			return row
		}
	}
	f.Fatal("missing active dispatch", rows)
	return nil
}
func TestTeamReviewRoundTrip(t *testing.T) {
	f := fixtureTeam(t, true)
	owner := f.start("")
	first := f.call(owner, "worker-start", orchestration.Flags{"spec": "Export Markdown"})
	worker := first["threadId"].(string)
	f.opened("astra", "gpt-6.3-astra")
	task := f.turn(worker, "Export Markdown")
	if e := f.report(first, "approved", "self approval"); e == nil {
		t.Fatal("self approval accepted")
	}
	f.check(f.report(first, "", "export ready"))
	f.finish(task)
	f.noWake(owner)
	review := f.turn("", "export ready")
	f.opened("reviewer", "review-model")
	check := f.dispatch(owner, review.thread)
	if review.thread == worker || check["role"] != "review" {
		t.Fatal(check)
	}
	if e := f.report(check, "", "empty"); e == nil {
		t.Fatal("missing verdict accepted")
	}
	f.check(f.report(check, "changes_requested", "preserve order"))
	f.finish(review)
	f.noWake(owner)
	if e := f.report(check, "approved", "stale verdict"); e == nil {
		t.Fatal("duplicate accepted")
	}
	_, e := f.orchestrationUI("orchestration/team-action", Request{ThreadID: owner, ID: check["id"].(string), Action: "fix"})
	f.check(e)
	fix := f.turn(worker, "preserve order")
	next := f.dispatch(owner, worker)
	if first["dispatchId"] == next["dispatchId"] {
		t.Fatal("attempt was reused")
	}
	write(t, f.ws.Path, "export.md", "correct order")
	f.check(f.report(next, "", "order fixed"))
	f.finish(fix)
	f.noWake(owner)
	review = f.turn(check["threadId"].(string), "order fixed")
	updated := f.dispatch(owner, review.thread)
	write(t, f.ws.Path, "export.md", "unexpected edit")
	if e := f.report(updated, "approved", "incorrect version"); e == nil {
		t.Fatal("stale review approved")
	}
	write(t, f.ws.Path, "export.md", "correct order")
	f.check(f.report(updated, "approved", "order verified"))
	f.finish(review)
	wake := f.turn(owner, "order verified")
	if !strings.Contains(wake.prompt, "order fixed") || strings.Contains(wake.prompt, "export ready") {
		t.Fatal(wake.prompt)
	}
	snap := f.finish(wake)
	if len(snap.Turns) != 2 {
		t.Fatal(snap.Turns)
	}
	for _, item := range snap.Items {
		if strings.Contains(string(item.Payload), "order verified") {
			t.Fatal("review leaked into main transcript")
		}
	}
	rows, e := f.orchestration.Workers(owner)
	f.check(e)
	if len(rows) != 4 || rows[3]["verdict"] != "approved" || rows[2]["taskStatus"] != "completed" {
		t.Fatal(rows)
	}
}

func TestTeamWorktreeAndStop(t *testing.T) {
	f := fixtureTeam(t, false)
	f.team.SeparateWorktrees = true
	f.team.MaxParallel = 2
	cfg, e := f.patch(1, []model.Team{f.team}, "dev")
	f.check(e)
	f.team = cfg.Teams[0]
	id := f.start("")
	for _, title := range []string{"markdown", "json"} {
		work := f.call(id, "worker-start", orchestration.Flags{"spec": title, "name": title})
		w := f.opened("astra", "gpt-6.3-astra")
		f.turn(work["threadId"].(string), title)
		if w.Workspace == f.ws.Path {
			t.Fatal("shared workspace")
		}
	}
	pending := f.call(id, "worker-start", orchestration.Flags{"spec": "tests"})
	if pending["status"] != "queued" {
		t.Fatal(pending)
	}
	_, e = f.orchestrationUI("orchestration/team-stop", Request{ThreadID: id})
	f.check(e)
	rows, e := f.orchestration.Workers(id)
	f.check(e)
	if len(rows) != 2 || rows[0]["workspaceId"] == rows[1]["workspaceId"] {
		t.Fatal(rows)
	}
	for _, r := range rows {
		if r["status"] != "stopped" {
			t.Fatal(r)
		}
	}
}

func TestTeamConcurrentFirstMessageAndIsolation(t *testing.T) {
	f := fixtureTeam(t, false)
	chat, err := f.CreateThread(ThreadCreateRequest{WorkspaceID: f.ws.ID, Provider: "astra"})
	f.check(err)
	req := f.request(chat.ID)
	result := make(chan error, 2)
	for range 2 {
		go func() { _, e := f.SendThread(req); result <- e }()
	}
	a, b := <-result, <-result
	if (a == nil) == (b == nil) {
		t.Fatalf("expected one admission: %v / %v", a, b)
	}
	f.opened("neon", "gemini-4-neon")
	snap := f.finish(f.turn(chat.ID, "Export Markdown"))
	if len(snap.Turns) != 1 || len(snap.Queue) != 0 {
		t.Fatal(snap.Turns, snap.Queue)
	}
	run := f.orchestration.CurrentTeamRun(chat.ID)
	_, err = f.SendThread(ThreadSendRequest{ID: chat.ID, Repo: f.project.Path, Prompt: "new request"})
	f.check(err)
	f.finish(f.turn(chat.ID, "new request"))
	if next := f.orchestration.CurrentTeamRun(chat.ID); next == "" || next == run {
		t.Fatal("reused a completed discussion")
	}
	if _, _, e := f.orchestration.Run(t.Context(), chat.ID, "orchestration.worker-start", orchestration.Flags{"run": run, "spec": "old request"}); e == nil {
		t.Fatal("old run accepted")
	}
}

func TestTeamRetryReusesRoleAndWorkspace(t *testing.T) {
	f := fixtureTeam(t, false)
	owner := f.start("")
	first := f.call(owner, "worker-start", orchestration.Flags{"spec": "Export Markdown"})
	id := first["threadId"].(string)
	f.opened("astra", "gpt-6.3-astra")
	v := f.turn(id, "Export Markdown")
	if _, e := f.cliWorktree(t.Context(), "", "create", orchestration.Flags{"cwd": f.ws.Path, "agent": "astra", "prompt": "direct agent"}); e == nil {
		t.Fatal("unscoped launch while team worker active")
	}
	if _, e := f.ArchiveThread(owner); e == nil {
		t.Fatal("archived a busy coordinator")
	}
	if e := f.DeleteThread(owner); e == nil {
		t.Fatal("deleted a busy coordinator")
	}
	if _, _, e := f.orchestration.Run(t.Context(), id, "orchestration.run-create", orchestration.Flags{"objective": "nested"}); e == nil {
		t.Fatal("nested run")
	}
	if _, _, e := f.orchestration.Run(t.Context(), owner, "worktree.create", orchestration.Flags{"agent": "neon", "prompt": "direct agent"}); e == nil {
		t.Fatal("bypassed team")
	}
	f.call(id, "send", orchestration.Flags{"type": "worker_done", "outcome": "failed", "to": "coordinator", "subject": "failed", "body": "missing input", "task-id": first["taskId"].(string), "dispatch-id": first["dispatchId"].(string)})
	f.finish(v)
	f.noWake(owner)
	r := Request{ThreadID: owner, ID: first["dispatchId"].(string), Action: "retry"}
	_, err := f.orchestrationUI("orchestration/team-action", r)
	f.check(err)
	second := f.turn(id, "Export Markdown")
	another := f.dispatch(owner, id)
	if another["workspaceId"] != f.ws.ID || another["role"] != "implementation" || another["agent"] != "astra" || another["retryOf"] != first["dispatchId"] {
		t.Fatal(another)
	}
	if _, err = f.orchestrationUI("orchestration/team-action", r); err == nil {
		t.Fatal("duplicate retry")
	}
	if err = f.report(first, "", "obsolete"); err == nil {
		t.Fatal("obsolete attempt returned")
	}
	f.check(f.report(another, "", "success after retry"))
	f.finish(second)
	f.finish(f.turn(owner, "success after retry"))
}

func TestTeamStopDoesNotAffectOtherRuns(t *testing.T) {
	f := fixtureTeam(t, false)
	a, b := f.start(""), f.start("")
	first := f.call(a, "worker-start", orchestration.Flags{"spec": "first"})
	id := first["threadId"].(string)
	f.opened("astra", "gpt-6.3-astra")
	f.turn(id, "first")
	queued := f.call(b, "worker-start", orchestration.Flags{"spec": "second"})
	if queued["status"] != "queued" {
		t.Fatal(queued)
	}
	_, err := f.orchestrationUI("orchestration/team-stop", Request{ThreadID: a})
	f.check(err)
	waitThread(t, f.Harness, id)
	next := f.turn("", "second")
	if next.thread == id || next.thread == a || next.thread == b {
		t.Fatal("wrong session after stop", next.thread)
	}
	d := f.dispatch(b, next.thread)
	f.check(f.report(d, "", "finished other run"))
	f.finish(next)
	f.finish(f.turn(b, "finished other run"))
	if rows, e := f.orchestration.QueuedTasks(a); e != nil || len(rows) != 0 {
		t.Fatal(rows, e)
	}
}

func TestTeamRejectsModelMismatch(t *testing.T) {
	f := fixtureTeam(t, false)
	snap, e := f.SendThread(f.request(""))
	f.check(e)
	cfg := f.opened("neon", "gemini-4-neon")
	if e = cfg.ConfirmModel("other"); e == nil {
		t.Fatal("model silently substituted")
	}
	f.finish(f.turn(snap.Thread.ID, "Export Markdown"))
	if _, _, e = f.orchestration.Run(t.Context(), snap.Thread.ID, "orchestration.worker-start", orchestration.Flags{"spec": "mismatched"}); e == nil {
		t.Fatal("mismatched model was allowed to start work")
	}
	list, e := f.db.ListThreads(f.project.Path, false)
	f.check(e)
	if len(list.Threads) != 1 {
		t.Fatal(list.Threads)
	}
}

func TestTeamReloadAfterTemplateRemoval(t *testing.T) {
	f := fixtureTeam(t, false)
	owner := f.start("")
	first := f.call(owner, "worker-start", orchestration.Flags{"spec": "Export Markdown"})
	id := first["threadId"].(string)
	config := f.opened("astra", "gpt-6.3-astra")
	f.check(config.ConfirmModel("gpt-6.3-astra"))
	task := f.turn(id, "Export Markdown")
	f.check(f.report(first, "", "export complete"))
	f.finish(task)
	f.finish(f.turn(owner, "export complete"))
	_, e := f.patch(1, []model.Team{}, "")
	f.check(e)
	restored, err := dbstore.Open(filepath.Join(f.store.Dir, "soviff.db"))
	f.check(err)
	defer restored.Close()
	for _, ref := range []string{owner, id} {
		chat, err := restored.GetThreadState(ref)
		f.check(err)
		if chat.Thread.Team == nil || chat.Thread.Team.Name != "Development" || chat.Thread.Team.Implementation.Model != "gpt-6.3-astra" {
			t.Fatal("missing saved team", chat.Thread)
		}
		if ref == id && (chat.Thread.TeamParentID != owner || chat.Thread.TeamRole != "implementation" || restored.ConfirmedModel(id) != "gpt-6.3-astra") {
			t.Fatal("missing worker assignment")
		}
	}
}

func TestTeamFolderAndDisabledOrchestration(t *testing.T) {
	f := fixtureTeam(t, false)
	path := t.TempDir()
	r := Request{}
	r.Path = path
	project, e := f.api.workspaceRoute("project/add", r)
	f.check(e)
	spaces, e := f.db.Workspaces(project.(model.Project).ID)
	f.check(e)
	req := f.request("")
	req.Repo, req.WorkspaceID = path, spaces[0].ID
	_, e = f.api.SetSettings(json.RawMessage(`{"orchestrationEnabled":false}`))
	f.check(e)
	if _, e = f.SendThread(req); e == nil {
		t.Fatal("orchestration disabled")
	}
	f.team.SeparateWorktrees = true
	cfg, e := f.patch(1, []model.Team{f.team}, "dev")
	f.check(e)
	f.team = cfg.Teams[0]
	req.TeamVersion = f.team.Version
	if _, e = f.SendThread(req); e == nil || !strings.Contains(e.Error(), "Git project") {
		t.Fatal("expected Git requirement", e)
	}
	f.team.SeparateWorktrees = false
	cfg, e = f.patch(2, []model.Team{f.team}, "dev")
	f.check(e)
	req.TeamVersion = cfg.Teams[0].Version
	snap, e := f.SendThread(req)
	f.check(e)
	f.finish(f.turn(snap.Thread.ID, "Export Markdown"))
	if snap.Thread.WorkspacePath != spaces[0].Path {
		t.Fatal(snap.Thread)
	}
}

func TestTeamFailedPreflightHasNoSideEffects(t *testing.T) {
	f := fixtureTeam(t, false)
	f.team.SeparateWorktrees = true
	cfg, e := f.patch(1, []model.Team{f.team}, "dev")
	f.check(e)
	f.team = cfg.Teams[0]
	owner := f.start("")
	_, e = f.api.SetSettings(json.RawMessage(`{"disabledAgents":["astra"]}`))
	f.check(e)
	if _, _, e = f.orchestration.Run(t.Context(), owner, "orchestration.worker-start", orchestration.Flags{"spec": "blocked change"}); e == nil {
		t.Fatal("disabled worker started")
	}
	f.noWake(owner)
	workspaces, e := f.db.Workspaces(f.project.ID)
	f.check(e)
	list, e := f.db.ListThreads(f.project.Path, false)
	f.check(e)
	if len(workspaces) != 1 || len(list.Threads) != 1 {
		t.Fatal("failed preflight created resources")
	}
}

func TestTeamFastWorkersWaitForCoordinatorAndSendOneResult(t *testing.T) {
	f := fixtureTeam(t, false)
	snap, e := f.SendThread(f.request(""))
	f.check(e)
	owner := snap.Thread.ID
	f.opened("neon", "gemini-4-neon")
	lead := f.turn(owner, "--task-title")
	var firstWorker string
	for _, title := range []string{"Check documentation", "Check examples"} {
		d := f.call(owner, "worker-start", orchestration.Flags{"spec": "# Task: " + title + "\nMore detailed acceptance criteria"})
		worker := d["threadId"].(string)
		if firstWorker == "" {
			firstWorker = worker
			f.opened("astra", "gpt-6.3-astra")
		} else if firstWorker != worker || len(f.probe.opened) != 0 {
			t.Fatal("shared writer or its session was replaced")
		}
		v := f.turn(worker, "SOVIFF_RESULT")
		if strings.Contains(v.prompt, "worker_done") {
			t.Fatal("worker was asked to submit a shell command")
		}
		if got := f.dispatch(owner, worker); got["title"] != title {
			t.Fatal(got)
		}
		f.orchestration.WorkerEvent(worker, "permission", "tool requires permission")
		f.call(worker, "send", orchestration.Flags{"to": "coordinator", "type": "status", "body": "working"})
		f.noWake(owner)
		f.check(f.orchestration.FinishTeamWorker(t.Context(), worker, title+" verified\nSOVIFF_RESULT "+d["dispatchId"].(string)+" succeeded"))
		f.finish(v)
		f.noWake(owner)
	}
	lead.finish <- nil
	answer := f.turn(owner, "Check documentation verified")
	if !strings.Contains(answer.prompt, "Check examples verified") || strings.Contains(answer.prompt, "tool requires permission") {
		t.Fatal(answer.prompt)
	}
	f.finish(answer)
	for range 3 {
		f.orchestration.DeliverTeamResult(owner)
	}
	done, e := f.GetThread(owner)
	f.check(e)
	if len(done.Turns) != 2 || len(done.Queue) != 0 {
		t.Fatal("duplicate response", done.Turns, done.Queue)
	}
}

func TestTeamResearchParallelReviewAndExclusiveWriter(t *testing.T) {
	f := fixtureTeam(t, true)
	f.team.ReadOnly = true
	f.team.MaxParallel = 2
	f.team.SeparateWorktrees = true
	if _, e := f.patch(1, []model.Team{f.team}, "dev"); e == nil {
		t.Fatal("research with worktrees allowed")
	}
	f.team.SeparateWorktrees = false
	cfg, e := f.patch(1, []model.Team{f.team}, "dev")
	f.check(e)
	f.team = cfg.Teams[0]
	owner := f.start("")
	writerTeam := f.team
	writerTeam.ReadOnly = false
	cfg, e = f.patch(cfg.TeamsVersion, []model.Team{writerTeam}, "dev")
	f.check(e)
	f.team = cfg.Teams[0]
	writer := f.start("")
	var tasks []mailTurn
	var reports []orchestration.Record
	receive := func(label string) mailTurn {
		select {
		case c := <-f.probe.opened:
			if c.PermissionMode != provider.TeamReadOnly || c.Workspace != f.ws.Path || c.SessionEnvironment != nil || len(c.MCPServers) != 0 {
				t.Fatalf("unexpected research policy: %s %s", c.PermissionMode, c.Workspace)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("research worker did not launch")
		}
		return f.turn("", label)
	}
	for _, title := range []string{"Audit docs", "Audit tests"} {
		d := f.call(owner, "worker-start", orchestration.Flags{"spec": title})
		if d["threadId"] == nil {
			t.Fatalf("parallel reader blocked: %v", d)
		}
		reports = append(reports, d)
		v := receive("Read-only research")
		tasks = append(tasks, v)
		if _, _, e = f.orchestration.Run(t.Context(), v.thread, "worktree.create", orchestration.Flags{"name": "bypass"}); e == nil {
			t.Fatal("research created a worktree")
		}
	}
	queued := f.call(writer, "worker-start", orchestration.Flags{"spec": "Write docs"})
	if queued["status"] != "queued" {
		t.Fatal("writer overlapped readers", queued)
	}
	var reviews []mailTurn
	for i, d := range reports {
		if err := f.orchestration.FinishTeamWorker(t.Context(), tasks[i].thread, "fake\nSOVIFF_RESULT "+reports[1-i]["dispatchId"].(string)+" succeeded"); err == nil {
			t.Fatal("wrong dispatch accepted")
		}
		f.check(f.report(d, "", []string{"docs checked", "tests checked"}[i]))
		f.finish(tasks[i])
		reviews = append(reviews, receive("changes_requested"))
		f.noWake(owner)
	}
	for i, review := range reviews {
		d := f.dispatch(owner, review.thread)
		if err := f.orchestration.FinishTeamWorker(t.Context(), review.thread, "invalid\nSOVIFF_RESULT "+d["id"].(string)+" succeeded"); err == nil {
			t.Fatal("review without verdict accepted")
		}
		f.check(f.orchestration.FinishTeamWorker(t.Context(), review.thread, []string{"docs verified", "tests verified"}[i]+"\nSOVIFF_RESULT "+d["id"].(string)+" approved"))
		f.finish(review)
		if i == 0 {
			f.noWake(owner)
		}
	}
	var answer, writeTurn mailTurn
	for range 2 {
		v := f.turn("", "")
		if v.thread == owner {
			answer = v
		} else {
			writeTurn = v
		}
	}
	if !strings.Contains(writeTurn.prompt, "Write docs") {
		t.Fatal("writer did not resume")
	}
	for _, part := range []string{"docs checked", "tests checked", "docs verified", "tests verified"} {
		if !strings.Contains(answer.prompt, part) {
			t.Fatal(answer.prompt)
		}
	}
	f.finish(answer)
	f.check(f.orchestration.StopTeam(t.Context(), writer))
}

func TestTeamIncompleteWorkerResultNeedsAttention(t *testing.T) {
	f := fixtureTeam(t, true)
	owner := f.start("")
	d := f.call(owner, "worker-start", orchestration.Flags{"spec": "Audit"})
	worker := d["threadId"].(string)
	v := f.turn(worker, "Audit")
	if e := f.orchestration.FinishTeamWorker(t.Context(), worker, "SOVIFF_RESULT "+d["dispatchId"].(string)+" succeeded"); e == nil {
		t.Fatal("empty report accepted")
	}
	f.finish(v)
	for range 100 {
		rows, e := f.orchestration.Workers(owner)
		f.check(e)
		if len(rows) == 1 && rows[0]["status"] == "failed" && rows[0]["reason"] != "" {
			f.noWake(owner)
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("missing result did not surface a retryable failure")
}

func TestTeamAssignmentsAndRunSummary(t *testing.T) {
	f := fixtureTeam(t, false)
	owner := f.start("")
	run := f.orchestration.CurrentTeamRun(owner)
	assign := func(flags orchestration.Flags) orchestration.Record {
		t.Helper()
		flags["role"] = "implementation"
		result, next, err := f.orchestration.Run(t.Context(), owner, "orchestration.worker-start", flags)
		if err != nil || !strings.Contains(next, "remaining planned tasks") {
			t.Fatal(next, err)
		}
		return result.(orchestration.Record)
	}
	first := assign(orchestration.Flags{"spec": "Write export"})
	worker := f.turn(first["threadId"].(string), "Write export")
	second := assign(orchestration.Flags{"spec": "Check export", "deps": first["taskId"].(string)})
	third := f.call(owner, "task-create", orchestration.Flags{"spec": "Document export", "depends-on": second["taskId"].(string)})
	if _, _, err := f.orchestration.Run(t.Context(), owner, "orchestration.worker-start", orchestration.Flags{"task": third["taskId"].(string), "deps": first["taskId"].(string)}); err == nil {
		t.Fatal("changed dependencies on an existing task")
	}
	last := assign(orchestration.Flags{"task": third["taskId"].(string), "task-title": "Documentation"})
	if second["status"] != "queued" || last["status"] != "queued" {
		t.Fatal(second, last)
	}
	info := f.call(owner, "run-show", orchestration.Flags{"run": run})
	if info["runId"] != run || info["tasks"] != int64(3) || info["activeWorkers"] != int64(1) || info["queued"] != int64(2) {
		t.Fatal(info)
	}
	list, _, err := f.orchestration.Run(t.Context(), owner, "orchestration.task-list", orchestration.Flags{"brief": "true"})
	if err != nil || list.([]orchestration.Record)[2]["title"] != "Documentation" {
		t.Fatal(list, err)
	}
	for i, task := range []orchestration.Record{first, second, third} {
		if i != 0 {
			worker = f.turn("", []string{"", "Check export", "Document export"}[i])
		}
		dispatch := f.dispatch(owner, worker.thread)
		if dispatch["taskId"] != task["taskId"] {
			t.Fatal(dispatch)
		}
		f.check(f.report(dispatch, "", "done"))
		f.finish(worker)
	}
	f.finish(f.turn(owner, "done"))
}

func TestTeamSharedCheckoutReviewsBeforeNextEdit(t *testing.T) {
	f := fixtureTeam(t, true)
	f.team.MaxParallel = 2
	cfg, err := f.patch(1, []model.Team{f.team}, "dev")
	f.check(err)
	f.team = cfg.Teams[0]
	owner := f.start("")
	first := f.call(owner, "worker-start", orchestration.Flags{"spec": "Write introduction"})
	worker := f.turn(first["threadId"].(string), "Write introduction")
	second := f.call(owner, "worker-start", orchestration.Flags{"spec": "Write conclusion"})
	if second["status"] != "queued" {
		t.Fatal(second)
	}
	write(t, f.ws.Path, "export.md", "Introduction")
	f.check(f.report(first, "", "intro ready"))
	f.finish(worker)
	review := f.turn("", "assigned role is review")
	if !strings.Contains(review.prompt, "intro ready") {
		t.Fatal(review.prompt)
	}
	f.check(f.report(f.dispatch(owner, review.thread), "approved", "intro checked"))
	f.finish(review)
	f.noWake(owner)
	next := f.turn("", "Write conclusion")
	write(t, f.ws.Path, "export.md", "Introduction and conclusion")
	f.check(f.report(f.dispatch(owner, next.thread), "", "conclusion ready"))
	f.finish(next)
	review = f.turn("", "assigned role is review")
	f.check(f.report(f.dispatch(owner, review.thread), "approved", "conclusion checked"))
	f.finish(review)
	final := f.turn(owner, "intro checked")
	if !strings.Contains(final.prompt, "conclusion checked") {
		t.Fatal(final.prompt)
	}
	f.finish(final)
}

func TestTeamReadOnlyWorkerPreservesProfileAndRejectsOtherAdapters(t *testing.T) {
	f := fixtureTeam(t, false)
	f.team.ReadOnly = true
	worker := model.Thread{ID: "test", Team: &f.team, TeamRole: "implementation", Repo: f.project.Path, WorkspacePath: f.ws.Path}
	cfg, err := f.sessionConfigFor(worker, Provider{ID: "astra", Kind: "fake", Binary: testcli.Placeholder(), Args: []string{"--profile", "audit team", "--sandbox", "danger-full-access"}})
	f.check(err)
	if got := strings.Join(cfg.Args, " "); got != "--profile audit team -c mcp_servers={}" {
		t.Fatal(got)
	}
	if _, err = f.sessionConfigFor(worker, Provider{ID: "astra", Kind: "claude", Binary: testcli.Placeholder()}); err == nil {
		t.Fatal("unsupported research adapter accepted")
	}
}
