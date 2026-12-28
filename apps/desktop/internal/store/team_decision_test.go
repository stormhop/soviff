package store

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestTeamDecisionShowsOnThreadAndWorkspace(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.AddProject(model.Project{ID: "p", Path: "/repo", DisplayName: "Test"}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := db.Workspaces("p")
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	ws := workspaces[0].ID
	if _, _, err := db.CreateThread(model.Thread{ID: "owner", WorkspaceID: ws, Repo: "/repo"}); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"INSERT INTO orch_runs(id,coordinator,objective) VALUES('run','owner','Export')",
		"INSERT INTO orch_team_runs(runId,threadId,workspaceId,teamId,teamVersion,teamJSON,maxParallel,separateWorktrees) VALUES('run','owner','" + ws + "','team',1,'{}',1,0)",
		"INSERT INTO orch_tasks(id,runId,spec,title,deps,status) VALUES('task','run','Review','Review','[]','completed')",
		"INSERT INTO orch_dispatches(id,runId,taskId,agent,status,keepOpen) VALUES('review','run','task','codex','succeeded',0)",
		"INSERT INTO orch_team_dispatches(dispatchId,role,provider,requestedModel,passedModel,spec,verdict) VALUES('review','review','codex','m','m','','changes_requested')",
	} {
		if _, err := db.db.Exec(query); err != nil {
			t.Fatal(query, err)
		}
	}
	check := func(waiting bool, status string) {
		t.Helper()
		list, err := db.TeamDecisions()
		if err != nil || list["owner"] != waiting {
			t.Fatal(list, err)
		}
		if err := db.PublishThread("owner"); err != nil {
			t.Fatal(err)
		}
		var raw string
		if err := db.db.QueryRow("SELECT data_json FROM events WHERE type='thread.updated' ORDER BY seq DESC LIMIT 1").Scan(&raw); err != nil {
			t.Fatal(err)
		}
		var thread model.Thread
		if err := json.Unmarshal([]byte(raw), &thread); err != nil || thread.NeedsDecision != waiting {
			t.Fatal(raw, err)
		}
		if w, err := db.Workspace(ws); err != nil || w.Status != status {
			t.Fatal(w.Status, err)
		}
	}
	check(true, "needs")
	if _, err := db.db.Exec("UPDATE orch_team_dispatches SET superseded=1"); err != nil {
		t.Fatal(err)
	}
	check(false, "idle")
}
