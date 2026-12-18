package api

import (
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func TestTeamFinalReviewAndWriterContext(t *testing.T) {
	f := fixtureTeam(t, true)
	f.team.FinalReview = true
	f.team.AdaptiveEffort = true
	cfg, err := f.patch(1, []model.Team{f.team}, "dev")
	f.check(err)
	f.team = cfg.Teams[0]
	snap, e := f.SendThread(f.request(""))
	f.check(e)
	owner := snap.Thread.ID
	f.opened("neon", "gemini-4-neon")
	lead := f.turn(owner, "dispatch immediately")
	first := f.call(owner, "worker-start", orchestration.Flags{"spec": "Design export"})
	id := first["threadId"].(string)
	f.opened("astra", "gpt-6.3-astra")
	v := f.turn(id, "Design export")
	f.check(f.report(first, "", "design ready"))
	f.finish(v)
	rows, err := f.orchestration.Workers(owner)
	if err != nil || len(rows) != 1 {
		t.Fatal("premature review", rows, err)
	}
	second := f.call(owner, "worker-start", orchestration.Flags{"spec": "Implement export", "deps": first["taskId"].(string), "complex": "true", "checks": "Run the export suite"})
	if second["threadId"] != id || second["effort"] != "max" {
		t.Fatal(second)
	}
	next := f.turn(id, "Run the export suite")
	ws, err := f.GetThread(id)
	if err != nil || len(ws.Turns) != 2 || ws.Thread.Settings.Effort != "max" {
		t.Fatal(ws.Thread, err)
	}
	if _, _, err = f.orchestration.Run(t.Context(), owner, "orchestration.worker-start", orchestration.Flags{"spec": "Duplicate", "checks": "Run the export suite"}); err == nil {
		t.Fatal("second plan owner accepted")
	}
	f.check(f.report(second, "", "implementation ready"))
	f.finish(next)
	rows, err = f.orchestration.Workers(owner)
	if err != nil || len(rows) != 2 {
		t.Fatal("review ran during dispatch", rows, err)
	}
	lead.finish <- nil
	review := f.turn("", "Review this entire feature")
	for _, text := range []string{"Design export", "design ready", "implementation ready", "Run the export suite"} {
		if !strings.Contains(review.prompt, text) {
			t.Fatal(review.prompt)
		}
	}
	rev := f.dispatch(owner, review.thread)
	f.check(f.report(rev, "changes_requested", "Correct export format"))
	f.finish(review)
	f.noWake(owner)
	f.check(f.orchestration.TeamAction(t.Context(), owner, rev["id"].(string), "fix"))
	fix := f.turn(id, "Correct export format")
	f.check(f.report(f.dispatch(owner, id), "", "corrected"))
	f.finish(fix)
	review = f.turn("", "Review this entire feature")
	if !strings.Contains(review.prompt, "design ready") || !strings.Contains(review.prompt, "corrected") {
		t.Fatal(review.prompt)
	}
	f.check(f.report(f.dispatch(owner, review.thread), "approved", "checked integrated changes"))
	f.finish(review)
	answer := f.turn(owner, "checked integrated changes")
	if !strings.Contains(answer.prompt, "design ready") || !strings.Contains(answer.prompt, "corrected") {
		t.Fatal(answer.prompt)
	}
	f.finish(answer)
	stats, err := f.db.TeamStats(f.orchestration.CurrentTeamRun(owner), time.Now())
	if err != nil || stats.Peak != 1 || stats.Checks != "Run the export suite" || len(stats.Steps) != 6 || stats.Average != 1 {
		t.Fatal(stats, err)
	}
}

func TestTeamResearchAlongsideWriter(t *testing.T) {
	f := fixtureTeam(t, false)
	f.team.MaxParallel = 3
	cfg, e := f.patch(1, []model.Team{f.team}, "dev")
	f.check(e)
	f.team = cfg.Teams[0]
	owner := f.start("")
	writer := f.call(owner, "worker-start", orchestration.Flags{"spec": "Write docs"})
	f.opened("astra", "gpt-6.3-astra")
	w := f.turn(writer["threadId"].(string), "Write docs")
	research := f.call(owner, "worker-start", orchestration.Flags{"spec": "Read API", "role": "research"})
	if research["role"] != "research" || research["threadId"] == writer["threadId"] {
		t.Fatal(research)
	}
	var c provider.SessionConfig
	select {
	case c = <-f.probe.opened:
	case <-time.After(4 * time.Second):
		t.Fatal("reader not started")
	}
	if c.PermissionMode != provider.TeamReadOnly || c.SessionEnvironment != nil || len(c.MCPServers) != 0 {
		t.Fatal("unsafe reader")
	}
	reader := f.turn(research["threadId"].(string), "Read-only research")
	if _, _, e = f.orchestration.Run(t.Context(), reader.thread, "worktree.create", orchestration.Flags{"name": "bypass"}); e == nil {
		t.Fatal("researcher created workspace")
	}
	next := f.call(owner, "worker-start", orchestration.Flags{"spec": "Update examples"})
	if next["status"] != "queued" {
		t.Fatal(next)
	}
	stats, err := f.db.TeamStats(f.orchestration.CurrentTeamRun(owner), time.Now().Add(time.Second))
	if err != nil || stats.Peak != 2 || stats.Queue < 1000 || stats.Average <= 1 || stats.Average > 2 || len(stats.Steps) != 4 {
		t.Fatal(stats, err)
	}
	f.check(f.report(research, "", "Found API docs"))
	f.finish(reader)
	f.noWake(owner)
	f.check(f.report(writer, "", "Docs drafted"))
	f.finish(w)
	second := f.turn("", "Found API docs")
	f.check(f.report(f.dispatch(owner, second.thread), "", "Examples ready"))
	f.finish(second)
	answer := f.turn(owner, "Found API docs")
	f.finish(answer)
}
