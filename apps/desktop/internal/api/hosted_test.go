package api

import (
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"os"
	"strings"
	"testing"
)

func TestLinkedIssueCommand(t *testing.T) {
	h, p := stageFourFixture(t)
	write(t, p.Path, "hunklo.yaml", "issueCommand: 'echo \"{{artifact_url}}\"'\n")
	run(t, p.Path, "add", "hunklo.yaml")
	run(t, p.Path, "commit", "-m", "Setup issue command")
	r := Request{ProjectID: p.ID}
	r.Source.Kind = "github"
	r.Source.Value = "https://github.com/example/notebook/issues/19"
	result, err := h.creationRoute("workspace/create", r)
	if err != nil {
		t.Fatal(err)
	}
	w := awaitSetup(t, h, result.(model.Workspace).ID, "needs-trust")
	r.ID = w.ID
	r.Hash = w.SetupHash
	if _, err = h.creationRoute("project/hooks/trust", r); err != nil {
		t.Fatal(err)
	}
	w = awaitSetup(t, h, w.ID, "ready")
	log, err := os.ReadFile(w.SetupLog)
	if err != nil || strings.TrimSpace(string(log)) != r.Source.Value {
		t.Fatal(string(log), err)
	}
}
func TestReviewFailurePublishesOnce(t *testing.T) {
	h, p := stageFourFixture(t)
	ws, err := h.workspaceList(p.ID)
	if err != nil || len(ws) != 1 {
		t.Fatal(ws, err)
	}
	r := model.HostedReview{Number: 42, Provider: "GitHub", FailureID: "GitHub-42-918", Checks: model.CheckSummary{Failed: 1}}
	for range 2 {
		if err = h.db.SetWorkspaceReview(ws[0], &r, "Improve search"); err != nil {
			t.Fatal(err)
		}
	}
	activity, err := h.db.Activities()
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, a := range activity {
		if a.Kind == "checks.failed" && a.WorkspaceID == ws[0].ID {
			n++
		}
	}
	if n != 1 {
		t.Fatal(activity)
	}
}
