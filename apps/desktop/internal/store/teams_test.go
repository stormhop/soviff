package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
)

func TestUpgradeTeamsFromEarlySchema(t *testing.T) {
	path := filepath.Join(t.TempDir(), "soviff.db")
	open := func() *Store {
		t.Helper()
		db, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		return db
	}
	s := open()
	_, err := s.db.Exec(`
 ALTER TABLE orch_team_dispatches DROP COLUMN superseded;
 ALTER TABLE orch_team_dispatches DROP COLUMN supersededBy;
 ALTER TABLE orch_team_dispatches DROP COLUMN spec;
 ALTER TABLE orch_team_dispatches DROP COLUMN report;
 ALTER TABLE orch_team_dispatches ADD COLUMN reportedModel TEXT NOT NULL DEFAULT '';
 ALTER TABLE orch_team_dispatches ADD COLUMN modelConfirmed BOOLEAN NOT NULL DEFAULT 0;
 ALTER TABLE orch_team_queue DROP COLUMN previousDispatch;
 ALTER TABLE orch_team_queue DROP COLUMN retryOf;
 INSERT INTO orch_runs(id,coordinator,objective) VALUES('run','owner','Inspect');
 INSERT INTO orch_team_runs(runId,threadId,workspaceId,teamId,teamVersion,teamJSON,maxParallel,separateWorktrees)
 VALUES('run','owner','main','dev',1,'{"id":"dev","implementation":{"provider":"codex","model":"astra"},"maxParallel":1}',1,0);`)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s = open()
	defer func() { s.Close() }()
	host := orchestration.Host{
		Options: func() orchestration.Options { return orchestration.Options{Enabled: true, Maximum: 1} },
		Create: func(_ context.Context, _ string, f orchestration.Flags) (string, string, error) {
			return "chat-" + f["name"], "main", nil
		},
		Launch: func(context.Context, string, string) error { return nil },
	}
	service := s.Orchestration(host)
	if rows, err := service.Workers("owner"); err != nil || len(rows) != 0 {
		t.Fatalf("before first dispatch: %v, %v", rows, err)
	}
	start := func(task string) orchestration.Record {
		t.Helper()
		r, _, err := service.Run(t.Context(), "owner", "orchestration.worker-start", orchestration.Flags{"spec": task})
		if err != nil {
			t.Fatal(err)
		}
		return r.(orchestration.Record)
	}
	first := start("Inspect")
	if first["dispatchId"] == nil {
		t.Fatal(first)
	}
	if second := start("Check"); second["status"] != "queued" {
		t.Fatal(second)
	}
	if _, err = s.db.Exec("UPDATE orch_team_dispatches SET spec='saved assignment',report='saved report' WHERE dispatchId=?", first["dispatchId"]); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s = open()
	service = s.Orchestration(host)
	workers, err := service.Workers("owner")
	if err != nil || len(workers) != 1 || workers[0]["spec"] != "saved assignment" || workers[0]["result"] != "saved report" || workers[0]["superseded"] != false {
		t.Fatalf("reopened workers: %+v, %v", workers, err)
	}
	queue, err := service.QueuedTasks("owner")
	if err != nil || len(queue) != 1 || queue[0]["title"] != "Check" {
		t.Fatalf("reopened queue: %+v, %v", queue, err)
	}
}

func TestTeamUpgradePreservesDispatchHistory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "soviff.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.db.Exec(`
		ALTER TABLE orch_team_dispatches DROP COLUMN spec;
		ALTER TABLE orch_team_dispatches DROP COLUMN report;
		ALTER TABLE orch_team_queue DROP COLUMN retryOf;
		INSERT INTO orch_runs(id,coordinator,objective) VALUES('run','owner','Inspect');
		INSERT INTO orch_tasks(id,runId,spec,title,deps,status,result)
			VALUES('task','run','Read README','Inspect','[]','completed','Final report');
		INSERT INTO orch_dispatches(id,runId,taskId,agent,status,keepOpen)
			VALUES('first','run','task','codex','failed',0),('second','run','task','codex','succeeded',0);
		INSERT INTO orch_team_dispatches(dispatchId,role,provider,requestedModel,passedModel,superseded,supersededBy)
			VALUES('first','implementation','codex','astra','astra',1,'second'),
			      ('second','implementation','codex','astra','astra',0,'');
		INSERT INTO orch_messages(id,runId,sender,recipient,type,subject,body,taskId,dispatchId)
			VALUES('message','run','worker','owner','worker_done','Failed','First report','task','first');
	`)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for id, expected := range map[string]string{"first": "First report", "second": "Final report"} {
		var spec, report, replacement string
		var superseded bool
		err = s.db.QueryRow("SELECT spec,report,superseded,supersededBy FROM orch_team_dispatches WHERE dispatchId=?", id).Scan(&spec, &report, &superseded, &replacement)
		if err != nil || spec != "Read README" || report != expected || superseded != (id == "first") || (id == "first" && replacement != "second") {
			t.Fatalf("dispatch %s: %q, %q, %t, %q, %v", id, spec, report, superseded, replacement, err)
		}
	}
}
