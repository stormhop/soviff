package orchestration

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const Schema = `
CREATE TABLE IF NOT EXISTS orch_runs(id TEXT PRIMARY KEY, coordinator TEXT NOT NULL,objective TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS orch_runs_coordinator ON orch_runs(coordinator);
CREATE TABLE IF NOT EXISTS orch_tasks(id TEXT PRIMARY KEY,runId TEXT NOT NULL REFERENCES orch_runs(id),spec TEXT NOT NULL,title TEXT NOT NULL,deps TEXT NOT NULL,status TEXT NOT NULL,result TEXT NOT NULL DEFAULT '',stage TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS orch_tasks_run ON orch_tasks(runId);
CREATE TABLE IF NOT EXISTS orch_dispatches(id TEXT PRIMARY KEY,runId TEXT NOT NULL REFERENCES orch_runs(id),taskId TEXT NOT NULL REFERENCES orch_tasks(id),threadId TEXT NOT NULL DEFAULT '',workspaceId TEXT NOT NULL DEFAULT '',agent TEXT NOT NULL,status TEXT NOT NULL,keepOpen BOOLEAN NOT NULL,retryOf TEXT NOT NULL DEFAULT '',releasedAt TEXT,startFailures INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS orch_active_thread ON orch_dispatches(threadId) WHERE threadId!='' AND status='running';
CREATE INDEX IF NOT EXISTS orch_dispatch_thread ON orch_dispatches(threadId);
CREATE TABLE IF NOT EXISTS orch_messages(id TEXT PRIMARY KEY,runId TEXT NOT NULL REFERENCES orch_runs(id),sender TEXT NOT NULL,recipient TEXT NOT NULL,type TEXT NOT NULL,subject TEXT NOT NULL,body TEXT NOT NULL,taskId TEXT NOT NULL,dispatchId TEXT NOT NULL,stopReason TEXT NOT NULL DEFAULT '',replyTo TEXT NOT NULL DEFAULT '',readAt TEXT,deliveredAt TEXT);
CREATE INDEX IF NOT EXISTS orch_inbox ON orch_messages(recipient,runId);
CREATE TABLE IF NOT EXISTS orch_gates(id TEXT PRIMARY KEY,runId TEXT NOT NULL REFERENCES orch_runs(id),taskId TEXT NOT NULL,question TEXT NOT NULL,options TEXT NOT NULL,resolution TEXT);
`

type Record map[string]any

func (r Record) str(key string) string { s, _ := r[key].(string); return s }

type reader interface {
	Query(string, ...any) (*sql.Rows, error)
}

func records(db reader, q string, args ...any) ([]Record, error) {
	rows, err := db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []Record{}
	for rows.Next() {
		vals := make([]any, len(cols))
		dest := make([]any, len(cols))
		for i := range vals {
			dest[i] = &vals[i]
		}
		if err = rows.Scan(dest...); err != nil {
			return nil, err
		}
		r := Record{}
		for i, k := range cols {
			r[k] = vals[i]
			if k == "keepOpen" {
				if v, ok := vals[i].(int64); ok {
					r[k] = v != 0
				}
			}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
func one(db reader, q string, args ...any) (Record, error) {
	rows, err := records(db, q, args...)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, Fail("not_found", "No matching record in this run")
	}
	return rows[0], nil
}
func id(prefix string) string { return prefix + "_" + rand.Text() }

type Options struct {
	Enabled, Approve, AutoClose bool
	Maximum, NestedDepth        int
}
type Host struct {
	Liveness  func(string) string
	Launch    func(context.Context, string, string) error
	Delivered func(string, string) bool
	Options   func() Options
	Create    func(context.Context, string, Flags) (string, string, error)
	Deliver   func(string, string, bool) error
	Inspect   func(string, int) (any, error)
	Stop      func(string) error
	Release   func(string) error
	Approve   func(string, string, string) error
	Worktree  func(context.Context, string, string, Flags) (any, error)
	Changed   func()
}
type Service struct {
	delivery    sync.Mutex
	workerClose sync.Mutex
	closeAfter  sync.Map
	db          *sql.DB
	host        Host
}

func New(db *sql.DB, host Host) *Service { return &Service{db: db, host: host} }
func (s *Service) Workers(coordinator string) ([]Record, error) {
	return records(s.db, `SELECT d.*,t.title,t.stage,r.coordinator FROM orch_dispatches d JOIN orch_tasks t ON t.id=d.taskId JOIN orch_runs r ON r.id=d.runId WHERE r.coordinator=? OR ?='' ORDER BY d.rowid`, coordinator, coordinator)
}
func (s *Service) QueuedTasks(coordinator string) ([]Record, error) {
	return records(s.db, `SELECT t.id,t.title,t.stage,t.status FROM orch_tasks t JOIN orch_runs r ON r.id=t.runId WHERE r.coordinator=? AND t.status IN ('ready','pending','blocked') AND NOT EXISTS(SELECT 1 FROM orch_dispatches d WHERE d.taskId=t.id AND d.status IN ('starting','running','stopping')) ORDER BY t.rowid`, coordinator)
}
func (s *Service) HasActiveDispatch(thread string) bool {
	if s == nil || thread == "" {
		return false
	}
	var exists bool
	err := s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM orch_dispatches WHERE threadId=? AND status IN ('starting','running'))", thread).Scan(&exists)
	return err == nil && exists
}
func (s *Service) DispatchActionUI(dispatchID, command string) error {
	switch command {
	case "worker-stop", "worker-release", "worker-keep-open":
	default:
		return Fail("invalid_argument", "Unknown worker action")
	}
	run, err := one(s.db, "SELECT r.* FROM orch_runs r JOIN orch_dispatches d ON d.runId=r.id WHERE d.id=?", dispatchID)
	if err != nil {
		return err
	}
	_, err = s.worker(command, run.str("coordinator"), run, Flags{"dispatch": dispatchID}, 0)
	if err == nil && s.host.Changed != nil {
		s.host.Changed()
	}
	return err
}

func (s *Service) ClearFailedUI(coordinator string) (int, error) {
	rows, err := records(s.db, `SELECT d.id, d.threadId FROM orch_dispatches d JOIN orch_runs r ON r.id=d.runId WHERE (r.coordinator=? OR ?='') AND d.status IN ('failed','lost','stopped','abandoned')`, coordinator, coordinator)
	if err != nil {
		return 0, err
	}
	count := 0
	for _, row := range rows {
		if thread := row.str("threadId"); thread != "" && s.host.Release != nil {
			_ = s.host.Release(thread)
		}
		if _, err := s.db.Exec("DELETE FROM orch_dispatches WHERE id=?", row.str("id")); err == nil {
			count++
		}
	}
	if count > 0 && s.host.Changed != nil {
		s.host.Changed()
	}
	return count, nil
}
func (s *Service) Run(ctx context.Context, caller, method string, f Flags) (any, string, error) {
	if err := Validate(method, f); err != nil {
		return nil, "", err
	}
	if method == "status" {
		return Record{"version": 1, "runtime": "Soviff"}, "", nil
	}
	if strings.HasPrefix(method, "worktree.") {
		r, e := s.host.Worktree(ctx, caller, strings.TrimPrefix(method, "worktree."), f)
		return r, "", e
	}
	if !strings.HasPrefix(method, "orchestration.") || caller == "" {
		return nil, "", Fail("invalid_caller", "Run orchestration commands from a Soviff chat")
	}
	if !s.host.Options().Enabled {
		return nil, "", Fail("disabled", "Enable agent orchestration in Settings")
	}
	cmd := strings.TrimPrefix(method, "orchestration.")
	if cmd == "run-create" {
		if strings.TrimSpace(f["objective"]) == "" {
			return nil, "", errors.New("An objective is required")
		}
		r := id("run")
		_, err := s.db.Exec("INSERT INTO orch_runs VALUES(?,?,?)", r, caller, f["objective"])
		return Record{"runId": r}, "", err
	}
	run, err := s.resolveRun(caller, cmd, f)
	if err != nil {
		return nil, "", err
	}
	coordinator := run.str("coordinator")
	runID := run.str("id")
	if coordinator != caller && !slices.Contains([]string{"send", "ask", "reply", "check", "inbox", "worker-show", "gate-create", "dispatch-show"}, cmd) {
		return nil, "", Fail("invalid_caller", "Only the coordinator can perform this action")
	}
	limit := 50
	if f["limit"] != "" {
		n, e := strconv.Atoi(f["limit"])
		if e != nil || n < 1 || n > 1000 {
			return nil, "", errors.New("Limit must be between 1 and 1000")
		}
		limit = n
	}
	var result any
	next := ""
	switch cmd {
	case "task-create":
		result, err = s.task(runID, f)
	case "task-list":
		columns := "*"
		if f["brief"] == "true" {
			columns = "id,runId,title,status"
		}
		result, err = records(s.db, "SELECT "+columns+" FROM orch_tasks WHERE runId=? AND (?='' OR status='ready') AND (?='' OR status=?) ORDER BY rowid", runID, f["ready"], f["status"], f["status"])
	case "task-update":
		status := f["status"]
		if !slices.Contains([]string{"ready", "blocked", "failed", "completed", "pending"}, status) {
			return nil, "", errors.New("Invalid task status")
		}
		task := first(f["id"], f["task"])
		tx, e := s.db.Begin()
		if e != nil {
			return nil, "", e
		}
		defer tx.Rollback()
		stage, hasStage := f["stage"]
		stage = strings.TrimSpace(stage)
		var res sql.Result
		if hasStage {
			res, e = tx.Exec("UPDATE orch_tasks SET status=?,result=?,stage=? WHERE runId=? AND id=? AND status!='dispatched' AND NOT EXISTS(SELECT 1 FROM orch_gates WHERE taskId=orch_tasks.id AND resolution IS NULL)", status, f["result"], stage, runID, task)
		} else {
			res, e = tx.Exec("UPDATE orch_tasks SET status=?,result=? WHERE runId=? AND id=? AND status!='dispatched' AND NOT EXISTS(SELECT 1 FROM orch_gates WHERE taskId=orch_tasks.id AND resolution IS NULL)", status, f["result"], runID, task)
		}
		if e = affected(res, e); e != nil {
			return nil, "", e
		}
		if e = refreshTasks(tx, runID); e != nil {
			return nil, "", e
		}
		err = tx.Commit()
		result = Record{"taskId": task, "status": status}
	case "worker-start":
		if f["task"] != "" && f["spec"] != "" {
			return nil, "", Fail("invalid_argument", "Choose --task or --spec")
		}
		result, err = s.start(ctx, runID, caller, f, nil)
		next = "End your turn. Soviff wakes you when mail arrives."
	case "worker-list":
		workers, e := records(s.db, "SELECT * FROM orch_dispatches WHERE runId=? ORDER BY rowid DESC", runID)
		seen := map[string]bool{}
		for _, worker := range workers {
			thread := worker.str("threadId")
			s.describeWorker(worker, !seen[thread])
			seen[thread] = true
		}
		slices.Reverse(workers)
		result, err = workers, e
	case "worker-show", "worker-read", "worker-stop", "worker-release", "worker-keep-open", "worker-abandon", "approve", "deny", "dispatch-show":
		result, err = s.worker(cmd, caller, run, f, limit)
	case "send", "ask", "reply":
		result, err = s.send(ctx, cmd, caller, run, f)
		if cmd == "ask" && f["wait"] != "true" {
			next = "End your turn. Soviff wakes you with the answer."
		}
		if f["type"] == "worker_done" {
			next = "End your turn. Your report has settled the task."
		}
	case "inbox", "check":
		result, err = s.inbox(cmd, runID, caller, limit)
	case "gate-create", "gate-resolve":
		result, err = s.gate(cmd, runID, caller, coordinator, f)
	case "reset":
		result, err = s.reset(runID, f)
	default:
		err = fmt.Errorf("Unknown orchestration command %q", cmd)
	}
	if err == nil && s.host.Changed != nil && !slices.Contains([]string{"task-list", "worker-list", "worker-show", "worker-read", "dispatch-show", "inbox"}, cmd) {
		s.host.Changed()
	}
	return result, next, err
}
func first(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
func affected(r sql.Result, e error) error {
	if e != nil {
		return e
	}
	n, e := r.RowsAffected()
	if e == nil && n == 0 {
		return Fail("dispatch_inactive", "Record is missing or no longer active")
	}
	return e
}
func list(raw string) []string {
	var values []string
	if json.Unmarshal([]byte(raw), &values) == nil && values != nil {
		return values
	}
	return strings.FieldsFunc(raw, func(r rune) bool { return r == ',' || r == '|' })
}
func (s *Service) task(run string, f Flags) (Record, error) {
	tx, e := s.db.Begin()
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	result, e := createTask(tx, run, f)
	if e != nil {
		return nil, e
	}
	return result, tx.Commit()
}
func createTask(tx *sql.Tx, run string, f Flags) (Record, error) {
	spec := strings.TrimSpace(f["spec"])
	if spec == "" || len(spec) > 60000 {
		return nil, errors.New("A task spec of up to 60000 bytes is required")
	}
	deps := list(first(f["depends-on"], f["deps"]))
	if deps == nil {
		deps = []string{}
	}
	status := "ready"
	for _, dep := range deps {
		r, e := one(tx, "SELECT status FROM orch_tasks WHERE id=? AND runId=?", dep, run)
		if e != nil {
			return nil, e
		}
		if r.str("status") != "completed" {
			status = "pending"
		}
	}
	raw, _ := json.Marshal(deps)
	task := id("task")
	title := first(f["task-title"], f["name"], strings.SplitN(spec, "\n", 2)[0])
	stage := strings.TrimSpace(f["stage"])
	_, err := tx.Exec("INSERT INTO orch_tasks(id,runId,spec,title,deps,status,stage) VALUES(?,?,?,?,?,?,?)", task, run, spec, title, string(raw), status, stage)
	if err != nil {
		return nil, err
	}
	rec := Record{"taskId": task, "runId": run, "title": title, "status": status}
	if stage != "" {
		rec["stage"] = stage
	}
	return rec, nil
}
func preamble(task, dispatch, spec string) string {
	return fmt.Sprintf(`You are working inside Soviff, a multi-agent IDE. You are a dispatched worker.
Your task ID is: %[1]s
Your dispatch ID is: %[2]s

The coordinator cannot see this chat. Reach it with the commands below. Ask, report a blocker, and finish with one worker_done. It needs no progress mail unless the task asks. Do only this task yourself unless the task asks for help.

To ask the coordinator, run this command, then end your turn. Soviff wakes you with the answer. Use ask for questions instead of a local interactive question prompt.
"$SOVIFF_CLI_COMMAND" orchestration ask --question "<your question>"

To finish, send exactly once. Give the coordinator three sentences: what you did, what you found, and what is left. Use --outcome failed only if you could not finish. Finished work is succeeded even when results are bad; list the problems in the body. Add --files-modified only with real values.
"$SOVIFF_CLI_COMMAND" orchestration send --to coordinator --type worker_done --subject "<short status>" --body "<summary>" --task-id %[1]s --dispatch-id %[2]s --outcome succeeded

After worker_done, end your turn. Do not start other work or run a sleep or poll loop. A direct user request is new work. More supervised work arrives in this chat as a fresh preamble and TASK block; follow it under its new Dispatch.

=== TASK ===
%[3]s`, task, dispatch, spec)
}
func (s *Service) start(ctx context.Context, run, caller string, f Flags, previous Record) (Record, error) {
	opts := s.host.Options()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	task := f["task"]
	if task == "" {
		r, e := createTask(tx, run, f)
		if e != nil {
			return nil, e
		}
		task = r.str("taskId")
	} else if stage := strings.TrimSpace(f["stage"]); stage != "" {
		if _, err = tx.Exec("UPDATE orch_tasks SET stage=? WHERE id=? AND runId=?", stage, task, run); err != nil {
			return nil, err
		}
	}
	t, err := one(tx, "SELECT * FROM orch_tasks WHERE id=? AND runId=?", task, run)
	if err != nil {
		return nil, err
	}
	failures := int64(0)
	if retry := f["retry-of"]; retry != "" {
		last, e := one(tx, "SELECT * FROM orch_dispatches WHERE taskId=? ORDER BY rowid DESC LIMIT 1", task)
		if e != nil || last.str("id") != retry || !slices.Contains([]string{"failed", "stopped", "lost"}, last.str("status")) {
			return nil, errors.New("Retry requires the newest failed dispatch")
		}
		failures, _ = last["startFailures"].(int64)
		if failures >= 3 {
			return nil, Fail("circuit_broken", "Three starts in this retry chain have failed")
		}
	}
	if t.str("status") != "ready" && !(t.str("status") == "failed" && f["retry-of"] != "") {
		return nil, Fail("dispatch_inactive", "Task is not ready")
	}
	var held bool
	if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM orch_gates WHERE taskId=? AND resolution IS NULL UNION ALL SELECT 1 FROM json_each(?) j JOIN orch_tasks parent ON j.value=parent.id WHERE parent.status!='completed')", task, t.str("deps")).Scan(&held); err != nil {
		return nil, err
	}
	if held {
		return nil, Fail("task_not_startable", "Task is waiting on a dependency or decision")
	}
	if opts.NestedDepth > 0 {
		var depth int
		err = tx.QueryRow(`WITH RECURSIVE ancestry(threadId,depth) AS (
			VALUES(?,0)
			UNION ALL
			SELECT r.coordinator,a.depth+1 FROM ancestry a
			JOIN orch_dispatches d ON d.rowid=(SELECT max(p.rowid) FROM orch_dispatches p WHERE p.threadId=a.threadId)
			JOIN orch_runs r ON r.id=d.runId WHERE a.depth<?
		) SELECT max(depth) FROM ancestry`, caller, opts.NestedDepth).Scan(&depth)
		if err != nil {
			return nil, err
		}
		if depth >= opts.NestedDepth {
			return nil, Fail("worker_depth", "Maximum nested worker depth reached")
		}
	}
	var active int
	if err = tx.QueryRow("SELECT count(*) FROM orch_dispatches WHERE status IN ('starting','running','stopping')").Scan(&active); err != nil {
		return nil, err
	}
	if active >= opts.Maximum {
		return nil, Fail("worker_limit", "Maximum parallel workers reached")
	}
	dispatch := id("dispatch")
	if _, err = tx.Exec("INSERT INTO orch_dispatches(id,runId,taskId,agent,status,keepOpen,retryOf,startFailures) VALUES(?,?,?,?,'starting',?,?,?)", dispatch, run, task, f["agent"], f["keep-open"] == "true", f["retry-of"], failures); err != nil {
		return nil, err
	}
	if _, err = tx.Exec("UPDATE orch_tasks SET status='dispatched' WHERE id=?", task); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	f["name"] = first(f["name"], t.str("title"))
	thread, ws := previous.str("threadId"), previous.str("workspaceId")
	if thread == "" {
		thread, ws, err = s.host.Create(ctx, caller, f)
	}
	if err == nil {
		_, err = s.db.Exec("UPDATE orch_dispatches SET threadId=?,workspaceId=?,agent=?,status='running' WHERE id=?", thread, ws, f["agent"], dispatch)
	}
	if err == nil {
		prompt := preamble(task, dispatch, t.str("spec"))
		if s.host.Launch != nil {
			err = s.host.Launch(ctx, thread, prompt)
		} else {
			err = s.host.Deliver(thread, prompt, false)
		}
	}
	if err != nil {
		var failure *Failure
		if errors.As(err, &failure) && failure.Code == "start_unknown" {
			return nil, err
		}
		if ws != "" {
			_, _ = s.db.Exec("UPDATE orch_dispatches SET workspaceId=? WHERE id=?", ws, dispatch)
		}
		s.failStart(run, task, dispatch, caller, err)
		return nil, Fail("agent_readiness", err.Error()+" (dispatch "+dispatch+")")
	}
	return Record{"runId": run, "taskId": task, "dispatchId": dispatch, "threadId": thread, "workspaceId": ws}, nil
}
func (s *Service) failStart(run, task, dispatch, caller string, cause error) {
	tx, e := s.db.Begin()
	if e != nil {
		return
	}
	defer tx.Rollback()
	if res, e := tx.Exec("UPDATE orch_dispatches SET status='failed',startFailures=startFailures+1 WHERE id=? AND status IN ('starting','running','stopping')", dispatch); affected(res, e) != nil {
		return
	}
	if _, e = tx.Exec("UPDATE orch_tasks SET status=CASE WHEN (SELECT startFailures FROM orch_dispatches WHERE id=?)>=3 THEN 'failed' ELSE 'ready' END WHERE id=?", dispatch, task); e != nil {
		return
	}
	msg, e := insertMail(tx, run, dispatch, caller, "escalation", "Worker could not start", cause.Error(), task, dispatch, "lost", "")
	if e == nil && tx.Commit() == nil {
		s.deliver(msg, false)
	}
}
func (s *Service) reset(run string, f Flags) (any, error) {
	if f["all"] == "" && f["tasks"] == "" && f["messages"] == "" {
		return nil, errors.New("Select --all, --tasks or --messages")
	}
	tx, e := s.db.Begin()
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	tables := []string{}
	if f["all"] != "" || f["messages"] != "" {
		tables = append(tables, "orch_messages")
	}
	if f["all"] != "" || f["tasks"] != "" {
		var active int
		if e = tx.QueryRow("SELECT count(*) FROM orch_dispatches WHERE runId=? AND status IN ('starting','running','stopping')", run).Scan(&active); e != nil || active != 0 {
			return nil, errors.New("Settle active workers before reset")
		}
		tables = append(tables, "orch_gates", "orch_dispatches", "orch_tasks")
	}
	for _, table := range tables {
		if _, e = tx.Exec("DELETE FROM "+table+" WHERE runId=?", run); e != nil {
			return nil, e
		}
	}
	return true, tx.Commit()
}
func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func (s *Service) Related(a, b string) bool {
	var related bool
	err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM orch_runs r WHERE (r.coordinator=? OR EXISTS(SELECT 1 FROM orch_dispatches d WHERE d.runId=r.id AND d.threadId=? AND status='running')) AND (r.coordinator=? OR EXISTS(SELECT 1 FROM orch_dispatches d WHERE d.runId=r.id AND d.threadId=? AND status='running')))`, a, a, b, b).Scan(&related)
	return err == nil && related
}

func (s *Service) resolveRun(caller, cmd string, f Flags) (Record, error) {
	tx, e := s.db.Begin()
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	run, err := one(tx, `SELECT r.* FROM orch_runs r WHERE (r.coordinator=? OR EXISTS(SELECT 1 FROM orch_dispatches d WHERE d.runId=r.id AND d.threadId=?)) AND (?='' OR r.id=?) ORDER BY r.rowid DESC LIMIT 1`, caller, caller, f["run"], f["run"])
	if err != nil && cmd == "worker-start" && f["spec"] != "" && f["run"] == "" {
		var missing *Failure
		if !errors.As(err, &missing) || missing.Code != "not_found" {
			return nil, err
		}
		runID := id("run")
		if _, e = tx.Exec("INSERT INTO orch_runs VALUES(?,?,?)", runID, caller, f["spec"]); e != nil {
			return nil, e
		}
		run = Record{"id": runID, "coordinator": caller}
		err = nil
	}
	if err != nil {
		return nil, err
	}
	return run, tx.Commit()
}
