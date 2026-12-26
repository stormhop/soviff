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

	"github.com/stormhop/soviff/apps/desktop/internal/model"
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
CREATE TABLE IF NOT EXISTS orch_team_runs(runId TEXT PRIMARY KEY REFERENCES orch_runs(id),threadId TEXT NOT NULL,workspaceId TEXT NOT NULL,teamId TEXT NOT NULL,teamVersion INTEGER NOT NULL,teamJSON TEXT NOT NULL,maxParallel INTEGER NOT NULL,separateWorktrees BOOLEAN NOT NULL,stopped BOOLEAN NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS orch_team_thread ON orch_team_runs(threadId,runId);
CREATE TABLE IF NOT EXISTS orch_team_dispatches(dispatchId TEXT PRIMARY KEY REFERENCES orch_dispatches(id),role TEXT NOT NULL,provider TEXT NOT NULL,requestedModel TEXT NOT NULL,passedModel TEXT NOT NULL,spec TEXT NOT NULL,report TEXT NOT NULL DEFAULT '',effort TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL DEFAULT '',fingerprintBefore TEXT NOT NULL DEFAULT '',fingerprintResult TEXT NOT NULL DEFAULT '',reviewOf TEXT NOT NULL DEFAULT '',verdict TEXT NOT NULL DEFAULT '',superseded BOOLEAN NOT NULL DEFAULT 0,supersededBy TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS orch_team_queue(taskId TEXT PRIMARY KEY REFERENCES orch_tasks(id),runId TEXT NOT NULL REFERENCES orch_runs(id),role TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,effort TEXT NOT NULL DEFAULT '',worktree TEXT NOT NULL DEFAULT '',reviewOf TEXT NOT NULL DEFAULT '',previousDispatch TEXT NOT NULL DEFAULT '',retryOf TEXT NOT NULL DEFAULT '',requestedAt TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',requested BOOLEAN NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS orch_team_queue_run ON orch_team_queue(runId,requestedAt);
CREATE TABLE IF NOT EXISTS orch_team_replacements(runId TEXT NOT NULL REFERENCES orch_team_runs(runId),taskId TEXT PRIMARY KEY REFERENCES orch_tasks(id),replacementId TEXT NOT NULL REFERENCES orch_tasks(id),changedAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orch_team_clarifications(dispatchId TEXT PRIMARY KEY REFERENCES orch_dispatches(id) ON DELETE CASCADE,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orch_team_plan(runId TEXT PRIMARY KEY REFERENCES orch_team_runs(runId),createdAt TEXT NOT NULL,assigning BOOLEAN NOT NULL DEFAULT 0,checks TEXT NOT NULL DEFAULT '',checkTask TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS orch_team_times(dispatchId TEXT PRIMARY KEY REFERENCES orch_dispatches(id) ON DELETE CASCADE,requestedAt TEXT NOT NULL,startedAt TEXT NOT NULL,endedAt TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS orch_team_turns(turnId TEXT PRIMARY KEY,runId TEXT NOT NULL REFERENCES orch_team_runs(runId),dispatchId TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS orch_team_turns_run ON orch_team_turns(runId,dispatchId);
CREATE TRIGGER IF NOT EXISTS orch_team_finished AFTER UPDATE OF status ON orch_dispatches
 WHEN OLD.status IN ('starting','running','stopping') AND NEW.status NOT IN ('starting','running','stopping')
 BEGIN UPDATE orch_team_times SET endedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE dispatchId=NEW.id; END;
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
			if slices.Contains([]string{"keepOpen", "superseded", "stopped", "requested", "canClarify"}, k) {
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
	Team        func(string) (*model.Team, string, string, error)
	Preflight   func(context.Context, string, Flags) error
	Fingerprint func(string) (string, error)
	Busy        func(string) bool
	Reusable    func(thread, coordinator, workspace, role string) bool
	HasContext  func(thread string) bool
	Research    func(thread, turn, evidence string)
	Liveness    func(string) string
	Launch      func(context.Context, string, string) error
	Delivered   func(string, string) bool
	Options     func() Options
	Create      func(context.Context, string, Flags) (string, string, error)
	Deliver     func(string, string, bool) error
	Inspect     func(string, int) (any, error)
	Stop        func(string) error
	Release     func(string) error
	Approve     func(string, string, string) error
	Worktree    func(context.Context, string, string, Flags) (any, error)
	Jira        func(ctx context.Context, caller, command string, f Flags) (any, error)
	Hosted      func(ctx context.Context, caller, provider, command string, change bool, f Flags) (any, error)
	Changed     func()
}
type Service struct {
	delivery    sync.Mutex
	workerClose sync.Mutex
	queuePump   sync.Mutex
	teamLaunch  sync.Mutex
	teamStartMu sync.Mutex
	teamStarts  map[string]context.CancelFunc
	closeAfter  sync.Map
	db          *sql.DB
	host        Host
}

func New(db *sql.DB, host Host) *Service {
	return &Service{db: db, host: host, teamStarts: map[string]context.CancelFunc{}}
}
func (s *Service) Workers(coordinator string) ([]Record, error) {
	if coordinator != "" {
		if run := s.VisibleTeamRun(coordinator); run != "" {
			rows, err := records(s.db, `SELECT d.*,t.title,t.stage,t.status AS taskStatus,td.spec,td.report AS result,r.coordinator,
    td.role,td.requestedModel,td.requestedModel AS model,td.passedModel,td.effort,td.reason,
    td.verdict,td.reviewOf,td.superseded,td.supersededBy,tr.stopped,tm.requestedAt,tm.startedAt,tm.endedAt
    FROM orch_dispatches d JOIN orch_tasks t ON t.id=d.taskId JOIN orch_runs r ON r.id=d.runId
    JOIN orch_team_runs tr ON tr.runId=r.id JOIN orch_team_dispatches td ON td.dispatchId=d.id
    LEFT JOIN orch_team_times tm ON tm.dispatchId=d.id
    WHERE d.runId=? ORDER BY d.rowid`, run)
			for _, row := range rows {
				row["refused"] = policyRefusal(row.str("reason"))
				row["canReplace"] = row.str("role") == "implementation" && slices.Contains([]string{"failed", "stopped"}, row.str("status")) && row["superseded"] != true && row["stopped"] != true
			}
			return rows, err
		}
	}
	return records(s.db, `SELECT d.*,t.title,t.stage,r.coordinator,td.role,
 (td.role='implementation' AND d.status IN ('failed','stopped') AND tr.stopped=0 AND td.superseded=0
 AND tr.rowid=(SELECT max(rowid) FROM orch_team_runs WHERE threadId=r.coordinator)
 AND d.rowid=(SELECT max(rowid) FROM orch_dispatches WHERE taskId=d.taskId)
 AND NOT EXISTS(SELECT 1 FROM orch_team_queue WHERE taskId=d.taskId AND requested=1)) AS canClarify
 FROM orch_dispatches d JOIN orch_tasks t ON t.id=d.taskId JOIN orch_runs r ON r.id=d.runId
 LEFT JOIN orch_team_dispatches td ON td.dispatchId=d.id LEFT JOIN orch_team_runs tr ON tr.runId=r.id
 WHERE r.coordinator=? OR ?='' ORDER BY d.rowid`, coordinator, coordinator)
}
func (s *Service) QueuedTasks(coordinator string) ([]Record, error) {
	if coordinator != "" {
		if run := s.VisibleTeamRun(coordinator); run != "" {
			return records(s.db, `SELECT t.id,t.runId,t.title,t.stage,t.status,q.role,q.reason,q.requestedAt
    FROM orch_team_queue q JOIN orch_tasks t ON t.id=q.taskId
    WHERE q.runId=? AND q.requested=1 AND t.status IN ('ready','pending','blocked')
    ORDER BY q.requestedAt,q.rowid`, run)
		}
	}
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
func (s *Service) RunningDispatch(thread string) string {
	var dispatch string
	_ = s.db.QueryRow("SELECT id FROM orch_dispatches WHERE threadId=? AND status='running'", thread).Scan(&dispatch)
	return dispatch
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
	rows, err := records(s.db, `SELECT d.id, d.threadId FROM orch_dispatches d JOIN orch_runs r ON r.id=d.runId WHERE (r.coordinator=? OR ?='') AND d.status IN ('failed','lost','stopped','abandoned') AND NOT EXISTS(SELECT 1 FROM orch_team_dispatches WHERE dispatchId=d.id)`, coordinator, coordinator)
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
	team, teamRole, _, teamErr := s.currentTeam(caller)
	if teamErr != nil {
		return nil, "", teamErr
	}
	if team != nil && method == "orchestration.run-create" {
		return nil, "", Fail("team_run_managed", "Team chats create runs when a user sends a new request")
	}
	if team != nil && method == "orchestration.worker-start" && teamRole != "coordinator" {
		return nil, "", Fail("invalid_caller", "Only the team coordinator can start workers")
	}
	if team == nil && method == "orchestration.worker-start" && f["role"] != "" {
		return nil, "", Fail("invalid_role", "The role flag is only available in a team chat")
	}
	if team != nil && method == "orchestration.reset" {
		return nil, "", Fail("team_run_managed", "Team history is managed by Soviff")
	}
	if team != nil && teamRole == "coordinator" && strings.HasPrefix(method, "orchestration.") && !slices.Contains([]string{"orchestration.inbox", "orchestration.check", "orchestration.worker-show", "orchestration.worker-read", "orchestration.reply"}, method) {
		current := s.CurrentTeamRun(caller)
		if current == "" || f["run"] != "" && f["run"] != current {
			return nil, "", Fail("team_run_mismatch", "Use the current team run")
		}
		f["run"] = current
	}
	if team != nil && (team.ReadOnly || teamRole == "research") && slices.Contains([]string{"worktree.create", "worktree.set", "worktree.rm"}, method) {
		return nil, "", Fail("read_only", "Read-only research cannot modify worktrees")
	}
	if team != nil && method == "worktree.create" && (f["agent"] != "" || f["prompt"] != "") {
		return nil, "", Fail("team_worker_managed", "Team workers must be started by the coordinator")
	}
	if strings.HasPrefix(method, "worktree.") {
		r, e := s.host.Worktree(ctx, caller, strings.TrimPrefix(method, "worktree."), f)
		return r, "", e
	}
	if strings.HasPrefix(method, "jira.") {
		if caller == "" {
			return nil, "", Fail("invalid_caller", "Run Jira commands from a Soviff chat")
		}
		command := strings.TrimPrefix(method, "jira.")
		if team != nil && (team.ReadOnly || teamRole == "research") && slices.Contains([]string{"comment", "move", "create"}, command) {
			return nil, "", Fail("read_only", "Read-only research cannot change Jira issues")
		}
		r, e := s.host.Jira(ctx, caller, command, f)
		return r, "", e
	}
	if service, command, _ := strings.Cut(method, "."); service == "github" || service == "gitlab" {
		provider := map[string]string{"github": "GitHub", "gitlab": "GitLab"}[service]
		if caller == "" {
			return nil, "", Fail("invalid_caller", "Run "+provider+" commands from a Soviff chat")
		}
		change := changesHosted(command)
		if change && team != nil && (team.ReadOnly || teamRole == "research") {
			return nil, "", Fail("read_only", "Read-only research cannot change anything on "+provider)
		}
		r, e := s.host.Hosted(ctx, caller, provider, command, change, f)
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
	case "run-show":
		result, err = one(s.db, `SELECT r.id AS runId,r.objective,r.coordinator,
			(SELECT count(*) FROM orch_tasks WHERE runId=r.id AND status!='superseded') AS tasks,
			(SELECT count(*) FROM orch_dispatches WHERE runId=r.id AND status IN ('starting','running','stopping')) AS activeWorkers,
			(SELECT count(*) FROM orch_team_queue WHERE runId=r.id AND requested=1) AS queued,
			tr.teamId,tr.maxParallel,tr.separateWorktrees,tr.stopped,p.checks,p.checkTask
			FROM orch_runs r LEFT JOIN orch_team_runs tr ON tr.runId=r.id LEFT JOIN orch_team_plan p ON p.runId=r.id WHERE r.id=?`, runID)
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
		if team != nil && status == "completed" && team.Review != nil {
			return nil, "", Fail("review_required", "Only the assigned reviewer can accept this task")
		}
		tx, e := s.db.Begin()
		if e != nil {
			return nil, "", e
		}
		defer tx.Rollback()
		if team != nil {
			var managed bool
			if e = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM orch_dispatches WHERE runId=? AND taskId=? UNION ALL SELECT 1 FROM orch_team_queue WHERE runId=? AND taskId=?)`, runID, task, runID, task).Scan(&managed); e != nil {
				return nil, "", e
			}
			if managed {
				return nil, "", Fail("team_task_managed", "Use the team actions for an assigned task")
			}
		}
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
		if team == nil && (f["checks"] != "" || f["complex"] != "") {
			return nil, "", Fail("invalid_argument", "Checks and adaptive effort are team options")
		}
		if f["task"] != "" && f["spec"] != "" {
			return nil, "", Fail("invalid_argument", "Choose --task or --spec")
		}
		if f["deps"] != "" || f["depends-on"] != "" {
			if team == nil || f["task"] != "" || f["spec"] == "" {
				return nil, "", Fail("invalid_argument", "Set dependencies on task-create or a new team worker-start with --spec")
			}
		}
		result, err = s.start(ctx, runID, caller, f, nil)
		if team != nil {
			next = "Assign any remaining planned tasks, including dependent tasks. Do not repeat this assignment. After all assignments, end your turn and wait for the combined results."
		} else {
			next = "End your turn. Soviff wakes you when mail arrives."
		}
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
	if err == nil && s.host.Changed != nil && !slices.Contains([]string{"run-show", "task-list", "worker-list", "worker-show", "worker-read", "dispatch-show", "inbox"}, cmd) {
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

func (s *Service) currentTeam(thread string) (*model.Team, string, string, error) {
	if s.host.Team == nil {
		return nil, "", "", nil
	}
	team, role, workspace, err := s.host.Team(thread)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", "", nil
	}
	return team, role, workspace, err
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
	if e = rejectTeamDuplicate(tx, run, f); e != nil {
		return nil, e
	}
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
	var team bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM orch_team_runs WHERE runId=?)", run).Scan(&team); err != nil {
		return nil, err
	}
	if team {
		title = shortTeamTitle(title)
	}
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

func queueTeamTask(tx *sql.Tx, run, task string, f Flags, reason string) error {
	_, err := tx.Exec(`INSERT INTO orch_team_queue(taskId,runId,role,provider,model,effort,worktree,reviewOf,previousDispatch,retryOf,requestedAt,reason,requested)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(taskId) DO UPDATE SET role=excluded.role,provider=excluded.provider,model=excluded.model,effort=excluded.effort,worktree=excluded.worktree,reviewOf=excluded.reviewOf,previousDispatch=excluded.previousDispatch,retryOf=excluded.retryOf,reason=excluded.reason,requested=1`, task, run, first(f["role"], "implementation"), f["agent"], f["model"], f["effort"], f["worktree"], f["review-of"], f["previous-dispatch"], f["retry-of"], now(), reason)
	return err
}
func preamble(task, dispatch, spec string, roles ...string) string {
	role := "worker"
	if len(roles) > 0 && roles[0] != "" {
		role = roles[0]
	}
	if role == "implementation" || role == "review" || role == "research" {
		return teamPreamble(task, dispatch, spec, role)
	}
	return fmt.Sprintf(`You are working inside Soviff, a multi-agent IDE. You are a dispatched worker. Your assigned role is %[4]s.
Your task ID is: %[1]s
Your dispatch ID is: %[2]s

The coordinator cannot see this chat. Reach it with the commands below. Ask, report a blocker, and finish with one worker_done. It needs no progress mail unless the task asks. Do only this task yourself unless the task asks for help.

To ask the coordinator, run this command, then end your turn. Soviff wakes you with the answer. Use ask for questions instead of a local interactive question prompt.
"$SOVIFF_CLI_COMMAND" orchestration ask --question "<your question>"

To finish, send exactly once. Give the coordinator three sentences: what you did, what you found, and what is left. Use --outcome failed only if you could not finish. Finished work is succeeded even when results are bad; list the problems in the body. Add --files-modified only with real values.
"$SOVIFF_CLI_COMMAND" orchestration send --to coordinator --type worker_done --subject "<short status>" --body "<summary>" --task-id %[1]s --dispatch-id %[2]s --outcome succeeded

After worker_done, end your turn. Do not start other work or run a sleep or poll loop. A direct user request is new work. More supervised work arrives in this chat as a fresh preamble and TASK block; follow it under its new Dispatch.

=== TASK ===
%[3]s`, task, dispatch, spec, role)
}
func (s *Service) start(ctx context.Context, run, caller string, f Flags, previous Record) (Record, error) {
	if retry := f["retry-of"]; retry != "" && s.CurrentTeamRun(caller) == run {
		var err error
		previous, err = one(s.db, `SELECT d.*,td.role,td.effort,td.reason,td.superseded FROM orch_dispatches d JOIN orch_team_dispatches td ON td.dispatchId=d.id WHERE d.id=? AND d.taskId=? AND d.runId=?`, retry, f["task"], run)
		if err != nil {
			return nil, err
		}
		if previous["superseded"] == true {
			return nil, Fail("review_superseded", "This assignment was replaced")
		}
		if policyRefusal(previous.str("reason")) {
			return nil, Fail("provider_refusal", "The provider declined this task. Wait for user clarification in the worker chat. Do not retry or create a substitute.")
		}
		if previous.str("role") != "implementation" {
			return nil, Fail("invalid_role", "Use the team panel to retry review")
		}
	}
	return s.startAs(ctx, run, caller, f, previous, "")
}
func (s *Service) startAs(ctx context.Context, run, caller string, f Flags, previous Record, internalRole string) (Record, error) {
	opts := s.host.Options()
	teamRun, team, teamWorkspace, teamMax, separate, err := s.teamRun(run)
	if err != nil {
		return nil, err
	}
	role := f["role"]
	if teamRun {
		if internalRole != "" {
			role = internalRole
		} else if role == "" {
			role = "implementation"
		}
		if role != "implementation" && role != "research" && !(role == "review" && internalRole == "review") {
			return nil, Fail("invalid_role", "Assign implementation or research. Reviews are scheduled automatically.")
		}
		if team == nil {
			return nil, Fail("team_unavailable", "The saved team configuration is unavailable")
		}
		if role == "research" && (team.ReadOnly || separate || teamMax < 2) {
			return nil, Fail("invalid_role", "Parallel research needs a shared implementation team with at least two slots")
		}
		assignment := team.Implementation
		if team.AdaptiveEffort && role == "implementation" && (f["complex"] == "true" || internalRole != "" && f["effort"] == "max" || previous.str("effort") == "max") {
			assignment.Effort = "max"
		} else if f["complex"] == "true" {
			return nil, Fail("invalid_argument", "Complex assignments require adaptive implementation effort")
		}
		if role == "review" {
			if team.Review == nil || internalRole != "review" {
				return nil, Fail("invalid_role", "Review tasks can only be started by Soviff")
			}
			assignment = *team.Review
		}
		if f["agent"] != "" && f["agent"] != assignment.Provider {
			return nil, Fail("role_conflict", "The requested agent does not match the implementation role")
		}
		if f["model"] != "" && f["model"] != assignment.Model {
			return nil, Fail("role_conflict", "The requested model does not match the implementation role")
		}
		if f["effort"] != "" && f["effort"] != assignment.Effort {
			return nil, Fail("role_conflict", "The requested effort does not match the implementation role")
		}
		f["role"], f["agent"], f["model"], f["effort"] = role, assignment.Provider, assignment.Model, assignment.Effort
		if previous != nil {
			original, lookupErr := one(s.db, `SELECT role,provider,requestedModel,effort FROM orch_team_dispatches WHERE dispatchId=?`, previous.str("id"))
			if lookupErr != nil || original.str("role") != role || original.str("provider") != assignment.Provider || original.str("requestedModel") != assignment.Model || original.str("effort") != assignment.Effort {
				return nil, Fail("role_conflict", "The previous worker belongs to a different role")
			}
			f["previous-dispatch"] = previous.str("id")
		}
		switch {
		case previous.str("workspaceId") != "":
			f["worktree"] = previous.str("workspaceId")
		case role == "review":
			if f["review-of"] == "" || f["worktree"] == "" {
				return nil, Fail("review_stale", "The review needs a specific implementation and workspace")
			}
		case separate:
			if f["worktree"] != "" && f["worktree"] != "new-child" {
				return nil, Fail("worktree_conflict", "Separate worktrees are enabled for this team")
			}
			f["worktree"] = "new-child"
		default:
			if f["worktree"] != "" && f["worktree"] != "current" && f["worktree"] != teamWorkspace {
				return nil, Fail("worktree_conflict", "Use the assigned team workspace")
			}
			f["worktree"] = teamWorkspace
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if teamRun {
		var current bool
		if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM orch_team_runs WHERE runId=? AND threadId=? AND stopped=0 AND rowid=(SELECT max(rowid) FROM orch_team_runs WHERE threadId=?))`, run, caller, caller).Scan(&current); err != nil {
			return nil, err
		}
		if !current {
			return nil, Fail("team_stopped", "The team run has stopped or changed")
		}
		if f["task"] != "" && internalRole == "" && previous == nil {
			var reserved bool
			if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM orch_team_queue WHERE taskId=? AND requested=1 UNION ALL SELECT 1 FROM orch_dispatches WHERE taskId=?)`, f["task"], f["task"]).Scan(&reserved); err != nil {
				return nil, err
			}
			if reserved {
				return nil, Fail("team_task_managed", "This task already has an assignment. Use the team panel to retry or request fixes.")
			}
			if title := strings.TrimSpace(f["task-title"]); title != "" {
				if _, err = tx.Exec("UPDATE orch_tasks SET title=? WHERE id=? AND runId=?", shortTeamTitle(title), f["task"], run); err != nil {
					return nil, err
				}
			}
		}
	}
	task := f["task"]
	if task == "" {
		if teamRun {
			if err = rejectTeamDuplicate(tx, run, f); err != nil {
				return nil, err
			}
		}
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
	if checks := strings.TrimSpace(f["checks"]); checks != "" {
		if !teamRun || role != "implementation" || separate || team.ReadOnly || len(checks) > 4000 {
			return nil, Fail("invalid_argument", "Assign a verification plan of up to 4000 bytes to one shared writer")
		}
		if err = affected(tx.Exec("UPDATE orch_team_plan SET checks=?,checkTask=? WHERE runId=? AND checkTask=''", checks, task, run)); err != nil {
			return nil, Fail("checks_assigned", "This run already has a verification owner")
		}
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
		if teamRun && (t.str("status") == "pending" || t.str("status") == "blocked") {
			if err = queueTeamTask(tx, run, task, f, "Waiting for dependencies or a decision"); err != nil {
				return nil, err
			}
			if err = tx.Commit(); err != nil {
				return nil, err
			}
			return Record{"runId": run, "taskId": task, "status": "queued", "reason": "Waiting for dependencies or a decision"}, nil
		}
		return nil, Fail("dispatch_inactive", "Task is not ready")
	}
	var held bool
	if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM orch_gates WHERE taskId=? AND resolution IS NULL UNION ALL SELECT 1 FROM json_each(?) j JOIN orch_tasks parent ON j.value=parent.id WHERE parent.status!='completed')", task, t.str("deps")).Scan(&held); err != nil {
		return nil, err
	}
	if held {
		if teamRun {
			if err = queueTeamTask(tx, run, task, f, "Waiting for dependencies or a decision"); err != nil {
				return nil, err
			}
			if err = tx.Commit(); err != nil {
				return nil, err
			}
			return Record{"runId": run, "taskId": task, "status": "queued", "reason": "Waiting for dependencies or a decision"}, nil
		}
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
	runActive := 0
	if err = tx.QueryRow("SELECT count(*) FROM orch_dispatches WHERE runId=? AND status IN ('starting','running','stopping')", run).Scan(&runActive); err != nil {
		return nil, err
	}
	maximum := opts.Maximum
	if maximum > 0 && active >= maximum || teamRun && teamMax > 0 && runActive >= teamMax {
		if teamRun {
			if err = queueTeamTask(tx, run, task, f, "Waiting for an available worker slot"); err != nil {
				return nil, err
			}
			if err = tx.Commit(); err != nil {
				return nil, err
			}
			return Record{"runId": run, "taskId": task, "status": "queued", "reason": "Waiting for an available worker slot"}, nil
		}
		return nil, Fail("worker_limit", "Maximum parallel workers reached")
	}
	checkoutReservation := first(f["worktree"], teamWorkspace)
	if teamRun && checkoutReservation == "new-child" {
		checkoutReservation = ""
	}
	if teamRun && checkoutReservation != "" {
		var conflicting bool
		if err = tx.QueryRow(`SELECT EXISTS(
    SELECT 1 FROM orch_dispatches d LEFT JOIN orch_team_runs tr ON tr.runId=d.runId
    LEFT JOIN orch_team_dispatches td ON td.dispatchId=d.id
    WHERE d.workspaceId=? AND d.status IN ('starting','running','stopping')
      AND NOT (d.runId=? AND (?='research' OR COALESCE(td.role,'')='research'))
      AND (?=0 OR COALESCE(json_extract(tr.teamJSON,'$.readOnly'),0)!=1)
    UNION ALL
    SELECT 1 FROM orch_team_queue q JOIN orch_team_runs tr ON tr.runId=q.runId
    WHERE q.worktree=? AND q.role='review' AND q.requested=1 AND tr.stopped=0
      AND ?='implementation' AND (?=0 OR COALESCE(json_extract(tr.teamJSON,'$.readOnly'),0)!=1)
  )`, checkoutReservation, run, role, team.ReadOnly, checkoutReservation, role, team.ReadOnly).Scan(&conflicting); err != nil {
			return nil, err
		}
		if conflicting {
			if err = queueTeamTask(tx, run, task, f, "Waiting for workspace access"); err != nil {
				return nil, err
			}
			if err = tx.Commit(); err != nil {
				return nil, err
			}
			return Record{"runId": run, "taskId": task, "status": "queued", "reason": "Waiting for workspace access"}, nil
		}
	}
	dispatch := id("dispatch")
	reservedWorkspace := ""
	if teamRun {
		reservedWorkspace = checkoutReservation
	}
	if _, err = tx.Exec("INSERT INTO orch_dispatches(id,runId,taskId,workspaceId,agent,status,keepOpen,retryOf,startFailures) VALUES(?,?,?,?,?,'starting',?,?,?)", dispatch, run, task, reservedWorkspace, f["agent"], f["keep-open"] == "true", f["retry-of"], failures); err != nil {
		return nil, err
	}
	if _, err = tx.Exec("UPDATE orch_tasks SET status='dispatched' WHERE id=?", task); err != nil {
		return nil, err
	}
	if teamRun {
		started := now()
		if _, err = tx.Exec(`INSERT INTO orch_team_times(dispatchId,requestedAt,startedAt)
 VALUES(?,COALESCE((SELECT requestedAt FROM orch_team_queue WHERE taskId=? AND requested=1),?),?)`, dispatch, task, started, started); err != nil {
			return nil, err
		}
		if _, err = tx.Exec("DELETE FROM orch_team_queue WHERE taskId=?", task); err != nil {
			return nil, err
		}
		if _, err = tx.Exec("INSERT INTO orch_team_dispatches(dispatchId,role,provider,requestedModel,passedModel,effort,reviewOf,spec) VALUES(?,?,?,?,?,?,?,?)", dispatch, role, f["agent"], f["model"], "", f["effort"], f["review-of"], t.str("spec")); err != nil {
			return nil, err
		}
		if role == "implementation" && f["previous-dispatch"] != "" {
			if _, err = tx.Exec("UPDATE orch_team_dispatches SET superseded=1,supersededBy=? WHERE role='review' AND reviewOf=?", dispatch, f["previous-dispatch"]); err != nil {
				return nil, err
			}
		}
	}
	startCtx := ctx
	var cancelStart context.CancelFunc
	if teamRun {
		startCtx, cancelStart = context.WithCancel(ctx)
		s.registerTeamStart(dispatch, cancelStart)
		defer s.finishTeamStart(dispatch)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	f["name"] = first(f["name"], t.str("title"))
	if teamRun {
		f["name"] = shortTeamTitle(f["name"])
	}
	if teamRun && f["worktree"] == "new-child" {
		name := []rune(f["name"])
		f["name"] = string(name[:min(len(name), 50)]) + "-" + dispatch[len(dispatch)-6:]
	}
	if teamRun && s.host.Preflight != nil {
		if err = s.host.Preflight(startCtx, caller, f); err != nil {
			if startCtx.Err() != nil {
				s.setTeamStartStopped(run, task, dispatch)
				return nil, Fail("team_stopped", "Team stopped while the worker was starting")
			}
			s.failStart(run, task, dispatch, caller, err)
			return nil, Fail("agent_readiness", err.Error()+" (dispatch "+dispatch+")")
		}
	}
	if teamRun && startCtx.Err() != nil {
		s.setTeamStartStopped(run, task, dispatch)
		return nil, Fail("team_stopped", "Team stopped while the worker was starting")
	}
	thread, ws := previous.str("threadId"), previous.str("workspaceId")
	if teamRun && role == "implementation" && !team.ReadOnly && !separate && thread == "" {
		var writer string
		err = s.db.QueryRow(`SELECT d.threadId FROM orch_dispatches d JOIN orch_team_dispatches td ON td.dispatchId=d.id
 WHERE d.runId=? AND d.workspaceId=? AND td.role='implementation' AND d.status='succeeded' AND d.threadId!=''
 AND td.superseded=0 AND td.provider=? AND td.requestedModel=? ORDER BY d.rowid DESC LIMIT 1`, run, teamWorkspace, f["agent"], f["model"]).Scan(&writer)
		if errors.Is(err, sql.ErrNoRows) {
			err = nil
		}
		if writer != "" && (s.host.Reusable == nil || s.host.Reusable(writer, caller, teamWorkspace, role)) {
			thread, ws = writer, teamWorkspace
			_, err = s.db.Exec(`UPDATE orch_dispatches SET keepOpen=1 WHERE id=? AND EXISTS(
 SELECT 1 FROM orch_dispatches WHERE threadId=? AND keepOpen=1 AND releasedAt IS NULL)`, dispatch, writer)
		}
	}
	recheck := ""
	if teamRun && role == "review" && thread == "" && s.host.Reusable != nil {
		thread, recheck, err = s.reviewerContext(run, caller, f)
		if thread != "" {
			ws = f["worktree"]
		}
	}
	if thread == "" && err == nil {
		thread, ws, err = s.host.Create(startCtx, caller, f)
	}
	if teamRun && (startCtx.Err() != nil || !s.teamStartActive(run, dispatch)) {
		if thread != "" && s.host.Stop != nil {
			_ = s.host.Stop(thread)
		}
		s.setTeamStartStopped(run, task, dispatch)
		return nil, Fail("team_stopped", "Team stopped while the worker was starting")
	}
	if err == nil && teamRun && team.Review != nil && role == "implementation" && s.host.Fingerprint != nil {
		var fingerprint string
		fingerprint, err = s.host.Fingerprint(ws)
		if err == nil {
			_, err = s.db.Exec("UPDATE orch_team_dispatches SET fingerprintBefore=? WHERE dispatchId=?", fingerprint, dispatch)
		}
	}
	if err == nil {
		spec := first(recheck, t.str("spec"))
		if teamRun && previous != nil && previous.str("threadId") == thread {
			spec, err = s.followupSpec(previous.str("id"), spec, role)
			if err != nil {
				s.failStart(run, task, dispatch, caller, err)
				return nil, err
			}
		}
		prompt := preamble(task, dispatch, spec, role)
		if teamRun {
			prompt = s.teamContext(run, task, role, thread, prompt)
		}
		if teamRun {
			s.teamLaunch.Lock()
			if startCtx.Err() != nil || !s.teamStartActive(run, dispatch) {
				err = Fail("team_stopped", "Team stopped while the worker was starting")
			} else {
				res, updateErr := s.db.Exec("UPDATE orch_dispatches SET threadId=?,workspaceId=?,agent=?,status='running' WHERE id=? AND status='starting'", thread, ws, f["agent"], dispatch)
				if updateErr != nil {
					err = updateErr
				} else if changed, rowsErr := res.RowsAffected(); rowsErr != nil || changed != 1 {
					err = Fail("team_stopped", "Team stopped while the worker was starting")
				} else if _, storeErr := s.db.Exec("UPDATE orch_team_dispatches SET passedModel=? WHERE dispatchId=?", f["model"], dispatch); storeErr != nil {
					err = storeErr
				} else if s.host.Launch != nil {
					err = s.host.Launch(startCtx, thread, prompt)
				} else {
					err = s.host.Deliver(thread, prompt, false)
				}
			}
			s.teamLaunch.Unlock()
		} else {
			_, err = s.db.Exec("UPDATE orch_dispatches SET threadId=?,workspaceId=?,agent=?,status='running' WHERE id=?", thread, ws, f["agent"], dispatch)
			if err == nil && s.host.Launch != nil {
				err = s.host.Launch(startCtx, thread, prompt)
			} else if err == nil {
				err = s.host.Deliver(thread, prompt, false)
			}
		}
	}
	if err != nil {
		var teamFailure *Failure
		teamStopped := errors.As(err, &teamFailure) && teamFailure.Code == "team_stopped"
		if teamRun && (errors.Is(err, context.Canceled) || startCtx.Err() != nil || teamStopped) {
			if thread != "" && s.host.Stop != nil {
				_ = s.host.Stop(thread)
			}
			s.setTeamStartStopped(run, task, dispatch)
			return nil, Fail("team_stopped", "Team stopped while the worker was starting")
		}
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
	receipt := Record{"runId": run, "taskId": task, "dispatchId": dispatch, "threadId": thread, "workspaceId": ws}
	if teamRun {
		receipt["role"], receipt["agent"], receipt["model"], receipt["effort"] = role, f["agent"], f["model"], f["effort"]
	}
	return receipt, nil
}

func (s *Service) teamRun(run string) (bool, *model.Team, string, int, bool, error) {
	row, err := one(s.db, "SELECT teamJSON,workspaceId,maxParallel,separateWorktrees FROM orch_team_runs WHERE runId=?", run)
	if err != nil {
		var failure *Failure
		if errors.As(err, &failure) && failure.Code == "not_found" {
			return false, nil, "", 0, false, nil
		}
		return false, nil, "", 0, false, err
	}
	team, err := snapshotTeam(row.str("teamJSON"))
	maximum, _ := row["maxParallel"].(int64)
	separate, _ := row["separateWorktrees"].(int64)
	return true, team, row.str("workspaceId"), int(maximum), separate != 0, err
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
	_, _ = tx.Exec("UPDATE orch_team_dispatches SET reason=? WHERE dispatchId=?", cause.Error(), dispatch)
	_, _ = tx.Exec("UPDATE orch_team_queue SET requested=0,reason=? WHERE taskId=?", cause.Error(), task)
	msg, e := insertMail(tx, run, dispatch, caller, "escalation", "Worker could not start", cause.Error(), task, dispatch, "lost", "")
	if e == nil && tx.Commit() == nil {
		s.deliver(msg, false)
		if s.host.Changed != nil {
			s.host.Changed()
		}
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
