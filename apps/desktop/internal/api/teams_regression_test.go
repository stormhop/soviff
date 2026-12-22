package api

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func (f *testTeam) eventually(what string, ok func() bool) {
	f.Helper()
	for range 300 {
		if ok() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	f.Fatal(what)
}

func (f *testTeam) followUp(owner, prompt string) {
	f.Helper()
	_, err := f.SendThread(ThreadSendRequest{ID: owner, Repo: f.project.Path, Prompt: prompt})
	f.check(err)
}

func TestTeamQuestionAfterResultsKeepsThem(t *testing.T) {
	f := fixtureTeam(t, false)
	owner := f.start("")
	run := f.orchestration.CurrentTeamRun(owner)
	first := f.call(owner, "worker-start", orchestration.Flags{"spec": "Export Markdown"})
	work := f.turn(first["threadId"].(string), "Export Markdown")
	f.check(f.report(first, "", "export ready"))
	f.finish(work)
	f.finish(f.turn(owner, "export ready"))

	f.followUp(owner, "Did everything finish?")
	question := f.turn(owner, "Did everything finish?")
	rows, err := f.orchestration.Workers(owner)
	if err != nil || len(rows) != 1 || rows[0]["id"] != first["dispatchId"] {
		t.Fatal("results disappeared while the coordinator answers", rows, err)
	}
	f.finish(question)
	f.eventually("question replaced the finished run", func() bool { return f.orchestration.CurrentTeamRun(owner) == run })
	rows, err = f.orchestration.Workers(owner)
	if err != nil || len(rows) != 1 {
		t.Fatal(rows, err)
	}

	f.followUp(owner, "Now export HTML")
	next := f.turn(owner, "Now export HTML")
	second := f.call(owner, "worker-start", orchestration.Flags{"spec": "Export HTML"})
	if second["runId"] == run {
		t.Fatal("new work joined the finished run")
	}
	f.finish(next)
	rows, err = f.orchestration.Workers(owner)
	if err != nil || len(rows) != 1 || rows[0]["id"] != second["dispatchId"] {
		t.Fatal(rows, err)
	}
}

func TestTeamQuestionAfterFailureKeepsRetry(t *testing.T) {
	f := fixtureTeam(t, false)
	owner := f.start("")
	first := f.call(owner, "worker-start", orchestration.Flags{"spec": "Export Markdown"})
	worker := first["threadId"].(string)
	work := f.turn(worker, "Export Markdown")
	f.call(worker, "send", orchestration.Flags{"type": "worker_done", "outcome": "failed", "to": "coordinator", "body": "missing input", "task-id": first["taskId"].(string), "dispatch-id": first["dispatchId"].(string)})
	f.finish(work)
	f.followUp(owner, "What went wrong?")
	f.finish(f.turn(owner, "What went wrong?"))
	f.eventually("failed attempt cannot be retried after a question", func() bool {
		_, err := f.orchestrationUI("orchestration/team-action", Request{ThreadID: owner, ID: first["dispatchId"].(string), Action: "retry"})
		return err == nil
	})
	f.turn(worker, "Export Markdown")
}

func TestTeamAcceptsDecoratedResultLine(t *testing.T) {
	for name, wrap := range map[string]func(string) string{
		"code":  func(s string) string { return "`" + s + "`" },
		"bold":  func(s string) string { return "**" + s + "**" },
		"fence": func(s string) string { return "```\n" + s + "\n```" },
	} {
		t.Run(name, func(t *testing.T) {
			f := fixtureTeam(t, false)
			owner := f.start("")
			d := f.call(owner, "worker-start", orchestration.Flags{"spec": "Audit"})
			worker := d["threadId"].(string)
			v := f.turn(worker, "Audit")
			f.check(f.orchestration.FinishTeamWorker(t.Context(), worker, "Audit finished\n\n"+wrap("SOVIFF_RESULT "+d["dispatchId"].(string)+" succeeded")))
			f.finish(v)
			answer := f.turn(owner, "Audit finished")
			if strings.Contains(answer.prompt, "SOVIFF_RESULT") || strings.Contains(answer.prompt, "```") {
				t.Fatal(answer.prompt)
			}
			f.finish(answer)
		})
	}
}

func TestTeamRetriedReviewChecksCurrentFiles(t *testing.T) {
	f := fixtureTeam(t, true)
	owner := f.start("")
	first := f.call(owner, "worker-start", orchestration.Flags{"spec": "Export Markdown"})
	work := f.turn(first["threadId"].(string), "Export Markdown")
	write(t, f.ws.Path, "export.md", "exported")
	f.check(f.report(first, "", "export ready"))
	f.finish(work)
	review := f.turn("", "export ready")
	write(t, f.ws.Path, "export.md", "edited during review")
	stale := f.dispatch(owner, review.thread)
	if err := f.report(stale, "approved", "looks fine"); err == nil {
		t.Fatal("stale review approved")
	}
	f.finish(review)
	f.eventually("stale review did not fail", func() bool {
		rows, _ := f.orchestration.Workers(owner)
		return len(rows) == 2 && rows[1]["status"] == "failed"
	})
	_, err := f.orchestrationUI("orchestration/team-action", Request{ThreadID: owner, ID: stale["dispatchId"].(string), Action: "retry-review"})
	f.check(err)
	again := f.turn("", "export ready")
	f.check(f.report(f.dispatch(owner, again.thread), "approved", "checked the edited file"))
	f.finish(again)
	f.finish(f.turn(owner, "checked the edited file"))
}

func (f *testTeam) say(thread, text string) {
	f.Helper()
	snap, err := f.GetThread(thread)
	f.check(err)
	payload, err := json.Marshal(model.MessagePayload{Text: text})
	f.check(err)
	sink := &threadSink{h: f.Harness, threadID: thread}
	sink.ItemCompleted(model.Item{ID: provider.NewID(), TurnID: snap.Turns[len(snap.Turns)-1].ID, Kind: model.ItemAssistantMessage, Status: model.ItemCompleted, Payload: payload})
}

func TestTeamKeepsReportWhenUserWritesToWorker(t *testing.T) {
	f := fixtureTeam(t, false)
	owner := f.start("")
	d := f.call(owner, "worker-start", orchestration.Flags{"spec": "Export Markdown"})
	worker := d["threadId"].(string)
	work := f.turn(worker, "Export Markdown")
	f.followUp(worker, "Is it done?")
	f.say(worker, "Export is ready\nSOVIFF_RESULT "+d["dispatchId"].(string)+" succeeded")
	work.finish <- nil
	reply := f.turn(worker, "Is it done?")
	f.say(worker, "Yes, it is done")
	reply.finish <- nil
	answer := f.turn(owner, "Export is ready")
	if !strings.Contains(answer.prompt, "Yes, it is done") {
		t.Fatal(answer.prompt)
	}
	f.finish(answer)
}
