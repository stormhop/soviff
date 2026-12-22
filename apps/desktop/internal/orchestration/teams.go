package orchestration

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func (s *Service) BeginTeamRun(threadID, objective string) (string, error) {
	if s.host.Team == nil {
		return "", Fail("team_unavailable", "This chat is not assigned to a team")
	}
	team, role, workspaceID, err := s.host.Team(threadID)
	if err != nil {
		return "", err
	}
	if team == nil || role != "coordinator" || strings.TrimSpace(objective) == "" {
		return "", Fail("invalid_caller", "Only a team coordinator can begin a team run")
	}
	if s.host.Options != nil && !s.host.Options().Enabled {
		return "", Fail("disabled", "Enable agent orchestration in Settings")
	}
	var latest Record
	latest, err = one(s.db, `SELECT r.id,tr.stopped FROM orch_runs r JOIN orch_team_runs tr ON tr.runId=r.id
		WHERE tr.threadId=? ORDER BY r.rowid DESC LIMIT 1`, threadID)
	if err == nil {
		stopped, _ := latest["stopped"].(bool)
		if !stopped {
			var unfinished int
			if err = s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM orch_tasks WHERE runId=? AND status NOT IN ('completed','failed','stopped','superseded'))", latest.str("id")).Scan(&unfinished); err != nil {
				return "", err
			}
			if unfinished != 0 {
				if s.host.Busy != nil && s.host.Busy(threadID) {
					if _, err := s.db.Exec("UPDATE orch_team_plan SET assigning=1 WHERE runId=?", latest.str("id")); err != nil {
						return "", err
					}
				}
				return latest.str("id"), nil
			}
		}
	} else if failure, ok := err.(*Failure); !ok || failure.Code != "not_found" {
		return "", err
	}
	teamJSON, err := json.Marshal(team)
	if err != nil {
		return "", err
	}
	maximum := team.MaxParallel
	if maximum < 1 {
		maximum = 1
	}
	runID := id("run")
	assigning := s.host.Busy != nil && s.host.Busy(threadID)
	tx, err := s.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("INSERT INTO orch_runs(id,coordinator,objective) VALUES(?,?,?)", runID, threadID, objective); err != nil {
		return "", err
	}
	if _, err = tx.Exec("INSERT INTO orch_team_runs(runId,threadId,workspaceId,teamId,teamVersion,teamJSON,maxParallel,separateWorktrees) VALUES(?,?,?,?,?,?,?,?)", runID, threadID, workspaceID, team.ID, team.Version, string(teamJSON), maximum, team.SeparateWorktrees); err != nil {
		return "", err
	}
	if _, err = tx.Exec("INSERT INTO orch_team_plan(runId,createdAt,assigning) VALUES(?,?,?)", runID, now(), assigning); err != nil {
		return "", err
	}
	return runID, tx.Commit()
}

func (s *Service) CurrentTeamRun(threadID string) string {
	var runID string
	err := s.db.QueryRow(`SELECT r.id FROM orch_runs r JOIN orch_team_runs tr ON tr.runId=r.id
		WHERE tr.threadId=? ORDER BY r.rowid DESC LIMIT 1`, threadID).Scan(&runID)
	if err != nil {
		return ""
	}
	return runID
}

const emptyFollowUps = `SELECT tr.runId FROM orch_team_runs tr WHERE tr.threadId=?
 AND NOT EXISTS(SELECT 1 FROM orch_tasks WHERE runId=tr.runId)
 AND NOT EXISTS(SELECT 1 FROM orch_messages WHERE runId=tr.runId)
 AND EXISTS(SELECT 1 FROM orch_team_runs earlier JOIN orch_dispatches d ON d.runId=earlier.runId
 WHERE earlier.threadId=tr.threadId AND earlier.rowid<tr.rowid)`

func dropEmptyFollowUps(tx *sql.Tx, thread string) error {
	runs, err := records(tx, emptyFollowUps, thread)
	if err != nil {
		return err
	}
	for _, run := range runs {
		for _, query := range []string{
			"DELETE FROM orch_team_turns WHERE runId=?",
			"DELETE FROM orch_team_plan WHERE runId=?",
			"DELETE FROM orch_team_runs WHERE runId=?",
			"DELETE FROM orch_runs WHERE id=?",
		} {
			if _, err = tx.Exec(query, run.str("runId")); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Service) settleFollowUps(thread string) error {
	if s.host.Busy != nil && s.host.Busy(thread) {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = dropEmptyFollowUps(tx, thread); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Service) VisibleTeamRun(threadID string) string {
	var runID string
	err := s.db.QueryRow(`SELECT tr.runId FROM orch_team_runs tr WHERE tr.threadId=?
 ORDER BY EXISTS(SELECT 1 FROM orch_tasks WHERE runId=tr.runId) DESC,tr.rowid DESC LIMIT 1`, threadID).Scan(&runID)
	if err != nil {
		return ""
	}
	return runID
}

func (s *Service) requestTeamStop(runID string) ([]Record, error) {
	s.teamLaunch.Lock()
	defer s.teamLaunch.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	for _, query := range []string{
		"UPDATE orch_team_runs SET stopped=1 WHERE runId=?",
		"DELETE FROM orch_team_queue WHERE runId=?",
		"UPDATE orch_tasks SET status='stopped',result='Team stopped' WHERE runId=? AND status IN ('ready','pending','blocked')",
		"UPDATE orch_tasks SET status='stopped',result='Team stopped' WHERE runId=? AND status='dispatched' AND EXISTS(SELECT 1 FROM orch_dispatches d WHERE d.taskId=orch_tasks.id AND d.status='starting')",
		"UPDATE orch_dispatches SET status='stopped' WHERE runId=? AND status='starting'",
		"UPDATE orch_dispatches SET status='stopping' WHERE runId=? AND status='running'",
	} {
		if _, err = tx.Exec(query, runID); err != nil {
			return nil, err
		}
	}
	rows, err := records(tx, "SELECT id,threadId,taskId FROM orch_dispatches WHERE runId=? AND status='stopping'", runID)
	if err != nil {
		return nil, err
	}
	return rows, tx.Commit()
}
func (s *Service) StopTeam(ctx context.Context, coordinator string) error {
	runID := s.CurrentTeamRun(coordinator)
	if runID == "" {
		return Fail("not_found", "No active team run")
	}
	starting, err := records(s.db, "SELECT id FROM orch_dispatches WHERE runId=? AND status IN ('starting','running')", runID)
	if err != nil {
		return err
	}
	for _, row := range starting {
		s.cancelTeamStart(row.str("id"))
	}
	rows, err := s.requestTeamStop(runID)
	if err != nil {
		return err
	}
	var stopErrors []string
	for _, row := range rows {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		stopErr := errors.New("Worker stop is unavailable")
		if s.host.Stop != nil {
			stopErr = s.host.Stop(row.str("threadId"))
		}
		if stopErr == nil {
			_, _ = s.db.Exec("UPDATE orch_dispatches SET status='stopped' WHERE id=? AND status='stopping'", row.str("id"))
			_, _ = s.db.Exec("UPDATE orch_tasks SET status='stopped',result='Team stopped' WHERE id=? AND status='dispatched'", row.str("taskId"))
		} else {
			stopErrors = append(stopErrors, fmt.Sprintf("%s: %v", row.str("id"), stopErr))
		}
	}
	if s.host.Changed != nil {
		s.host.Changed()
	}
	if len(stopErrors) > 0 {
		return Fail("stop_unknown", strings.Join(stopErrors, "; "))
	}
	return nil
}

func (s *Service) TeamAction(ctx context.Context, coordinator, dispatchID, action string) error {
	return s.teamAction(ctx, coordinator, dispatchID, action, "")
}

func (s *Service) ClarifyTask(ctx context.Context, coordinator, thread, dispatchID, body string) error {
	var worker string
	if err := s.db.QueryRow("SELECT d.threadId FROM orch_dispatches d WHERE d.id=? AND d.rowid=(SELECT max(rowid) FROM orch_dispatches WHERE threadId=d.threadId)", dispatchID).Scan(&worker); err != nil || worker == "" || worker != thread {
		return Fail("invalid_caller", "This task belongs to another worker")
	}
	body = strings.TrimSpace(body)
	if body == "" || len(body) > 12000 {
		return Fail("invalid_argument", "Provide a clarification of up to 12000 bytes")
	}
	return s.teamAction(ctx, coordinator, dispatchID, "retry", body)
}

func (s *Service) teamAction(ctx context.Context, coordinator, dispatchID, action, clarification string) error {
	if action != "fix" && action != "retry" && action != "retry-review" {
		return Fail("invalid_argument", "Unknown team action")
	}
	if err := s.settleFollowUps(coordinator); err != nil {
		return err
	}
	if s.CurrentTeamRun(coordinator) != s.VisibleTeamRun(coordinator) {
		return Fail("coordinator_busy", "Wait for the coordinator to finish its reply")
	}
	row, err := one(s.db, `SELECT d.*,t.spec,t.result AS taskResult,t.status AS taskStatus,tr.threadId AS owner,CASE WHEN tr.stopped THEN 'true' ELSE 'false' END AS teamStopped,td.role,td.effort,td.reason,td.verdict,td.reviewOf,td.superseded
		FROM orch_dispatches d JOIN orch_tasks t ON t.id=d.taskId JOIN orch_team_runs tr ON tr.runId=d.runId
		LEFT JOIN orch_team_dispatches td ON td.dispatchId=d.id
		WHERE d.id=? AND d.runId=?`, dispatchID, s.CurrentTeamRun(coordinator))
	if err != nil {
		return err
	}
	if row.str("owner") != coordinator || row.str("teamStopped") == "true" {
		return Fail("invalid_caller", "Dispatch does not belong to the active team run")
	}
	if row["superseded"] == true {
		return Fail("review_superseded", "This assignment was replaced")
	}
	if clarification != "" {
		if row.str("role") != "implementation" || row.str("threadId") == "" || !slices.Contains([]string{"failed", "stopped"}, row.str("status")) || s.host.Reusable != nil && !s.host.Reusable(row.str("threadId"), coordinator, row.str("workspaceId"), row.str("role")) {
			return Fail("dispatch_inactive", "The original worker must be available and idle")
		}
	} else if policyRefusal(row.str("reason")) {
		return Fail("provider_refusal", "The provider declined this task. Do not replay the rejected request.")
	}
	if action == "fix" {
		if row.str("role") != "review" || row.str("verdict") != "changes_requested" || row["superseded"] == true {
			return Fail("dispatch_inactive", "Only a review with requested changes can be sent for fixes")
		}
		latestReview, e := one(s.db, "SELECT dispatchId FROM orch_team_dispatches WHERE role='review' AND reviewOf=? ORDER BY rowid DESC LIMIT 1", row.str("reviewOf"))
		if e != nil || latestReview.str("dispatchId") != dispatchID {
			return Fail("review_superseded", "Only the latest review can be sent for fixes")
		}
		implementation, e := one(s.db, "SELECT d.*,td.role,td.provider,td.requestedModel,td.effort FROM orch_dispatches d JOIN orch_team_dispatches td ON td.dispatchId=d.id WHERE d.id=? AND td.role='implementation'", row.str("reviewOf"))
		if e != nil {
			return e
		}
		taskID := implementation.str("taskId")
		tx, e := s.db.Begin()
		if e != nil {
			return e
		}
		var result sql.Result
		result, e = tx.Exec("UPDATE orch_tasks SET status='ready',spec=spec||char(10)||char(10)||'Review feedback:'||char(10)||?,result='' WHERE id=? AND runId=? AND status='blocked' AND EXISTS(SELECT 1 FROM orch_team_dispatches td JOIN orch_dispatches d ON d.id=td.dispatchId WHERE td.role='review' AND td.superseded=0 AND td.dispatchId=? AND td.reviewOf=(SELECT id FROM orch_dispatches WHERE taskId=orch_tasks.id ORDER BY rowid DESC LIMIT 1))", row.str("taskResult"), taskID, implementation.str("runId"), dispatchID)
		if e == nil {
			var changed int64
			changed, e = result.RowsAffected()
			if e == nil && changed == 0 {
				e = Fail("dispatch_inactive", "Review task was already handled")
			}
		}
		if e == nil {
			e = queueTeamTask(tx, implementation.str("runId"), taskID, Flags{"role": "implementation", "agent": implementation.str("provider"), "model": implementation.str("requestedModel"), "effort": implementation.str("effort"), "worktree": implementation.str("workspaceId"), "previous-dispatch": implementation.str("id")}, "Waiting for a worker slot")
		}
		if e == nil {
			_, e = tx.Exec("UPDATE orch_team_dispatches SET superseded=1,supersededBy='pending-fix' WHERE dispatchId=?", dispatchID)
		}
		if e == nil {
			e = tx.Commit()
		} else {
			tx.Rollback()
		}
		if e != nil {
			return e
		}
		s.pumpTeamQueue(ctx)
		return nil
	}
	if failures, _ := row["startFailures"].(int64); failures >= 3 {
		return Fail("circuit_broken", "Three starts in this retry chain have failed")
	}
	if row.str("status") != "failed" && row.str("status") != "stopped" && row.str("status") != "lost" {
		return Fail("dispatch_inactive", "Only a failed or stopped attempt can be retried")
	}
	latest, err := one(s.db, "SELECT id FROM orch_dispatches WHERE taskId=? ORDER BY rowid DESC LIMIT 1", row.str("taskId"))
	if err != nil || latest.str("id") != dispatchID {
		return Fail("dispatch_inactive", "Only the latest attempt can be retried")
	}
	if action == "retry-review" && row.str("role") != "review" {
		return Fail("invalid_role", "Retry review requires a review dispatch")
	}
	if action == "retry" && row.str("role") == "review" {
		return Fail("invalid_role", "Use retry-review for a review dispatch")
	}
	run, err := one(s.db, "SELECT teamJSON FROM orch_team_runs WHERE runId=?", row.str("runId"))
	if err != nil {
		return err
	}
	team, err := snapshotTeam(run.str("teamJSON"))
	if err != nil {
		return err
	}
	role := row.str("role")
	assignment := team.Implementation
	if role == "implementation" && team.AdaptiveEffort && row.str("effort") == "max" {
		assignment.Effort = "max"
	}
	if role == "review" {
		if team.Review == nil {
			return Fail("invalid_role", "This team has no reviewer")
		}
		assignment = *team.Review
	}
	fingerprint := ""
	if role == "review" && s.host.Fingerprint != nil {
		if fingerprint, err = s.host.Fingerprint(row.str("workspaceId")); err != nil {
			return err
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	err = affected(tx.Exec(`UPDATE orch_tasks SET status='ready' WHERE id=? AND runId=? AND status IN ('failed','stopped','ready') AND NOT EXISTS(SELECT 1 FROM orch_team_queue q WHERE q.taskId=orch_tasks.id AND q.requested=1) AND (SELECT id FROM orch_dispatches WHERE taskId=orch_tasks.id ORDER BY rowid DESC LIMIT 1)=?`, row.str("taskId"), row.str("runId"), dispatchID))
	if err == nil && fingerprint != "" {
		err = refreshReviewVersion(tx, row.str("taskId"), row.str("reviewOf"), fingerprint)
	}
	if err == nil && clarification != "" {
		_, err = tx.Exec("INSERT INTO orch_team_clarifications(dispatchId,body) VALUES(?,?)", dispatchID, clarification)
	}
	if err == nil {
		err = queueTeamTask(tx, row.str("runId"), row.str("taskId"), Flags{"role": role, "agent": assignment.Provider, "model": assignment.Model, "effort": assignment.Effort, "worktree": row.str("workspaceId"), "review-of": row.str("reviewOf"), "previous-dispatch": dispatchID, "retry-of": dispatchID}, "Waiting for a worker slot")
	}
	if err == nil {
		err = tx.Commit()
	} else {
		tx.Rollback()
	}
	if err != nil {
		return err
	}
	s.pumpTeamQueue(ctx)
	return nil
}

func refreshReviewVersion(tx *sql.Tx, task, implementation, fingerprint string) error {
	if _, err := tx.Exec(`UPDATE orch_tasks SET spec=replace(spec,' → '||(SELECT fingerprintResult FROM orch_team_dispatches WHERE dispatchId=?),' → '||?)
 WHERE id=? AND EXISTS(SELECT 1 FROM orch_team_dispatches WHERE dispatchId=? AND fingerprintResult!='')`, implementation, fingerprint, task, implementation); err != nil {
		return err
	}
	_, err := tx.Exec("UPDATE orch_team_dispatches SET fingerprintResult=? WHERE dispatchId=? AND role='implementation'", fingerprint, implementation)
	return err
}

func snapshotTeam(raw string) (*model.Team, error) {
	var team model.Team
	err := json.Unmarshal([]byte(raw), &team)
	return &team, err
}

func (s *Service) registerTeamStart(dispatch string, cancel context.CancelFunc) {
	s.teamStartMu.Lock()
	s.teamStarts[dispatch] = cancel
	s.teamStartMu.Unlock()
}

func (s *Service) cancelTeamStart(dispatch string) {
	s.teamStartMu.Lock()
	cancel := s.teamStarts[dispatch]
	s.teamStartMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func (s *Service) finishTeamStart(dispatch string) {
	s.teamStartMu.Lock()
	cancel := s.teamStarts[dispatch]
	delete(s.teamStarts, dispatch)
	s.teamStartMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func (s *Service) teamStartActive(run, dispatch string) bool {
	var active int
	err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM orch_dispatches d JOIN orch_team_runs tr ON tr.runId=d.runId
		WHERE d.id=? AND d.runId=? AND d.status='starting' AND tr.stopped=0)`, dispatch, run).Scan(&active)
	return err == nil && active != 0
}

func (s *Service) setTeamStartStopped(run, task, dispatch string) {
	tx, err := s.db.Begin()
	if err != nil {
		return
	}
	defer tx.Rollback()
	_, _ = tx.Exec("UPDATE orch_dispatches SET status='stopped' WHERE id=? AND runId=? AND status IN ('starting','stopping')", dispatch, run)
	_, _ = tx.Exec("UPDATE orch_tasks SET status='stopped',result='Team stopped' WHERE id=? AND status='dispatched'", task)
	_, _ = tx.Exec("UPDATE orch_team_queue SET requested=0,reason='Team stopped' WHERE taskId=?", task)
	_ = tx.Commit()
}

func (s *Service) pumpTeamQueue(ctx context.Context) {
	s.queuePump.Lock()
	defer s.queuePump.Unlock()
	items, err := records(s.db, `SELECT q.*,r.coordinator,t.status AS taskStatus,tr.threadId,tr.stopped
		FROM orch_team_queue q JOIN orch_runs r ON r.id=q.runId JOIN orch_tasks t ON t.id=q.taskId
		JOIN orch_team_runs tr ON tr.runId=q.runId WHERE q.requested=1 AND tr.stopped=0
		AND t.status IN ('ready','pending') ORDER BY q.role='review' DESC,q.requestedAt,q.rowid`)
	if err != nil {
		return
	}
	for _, item := range items {
		if ctx.Err() != nil {
			return
		}
		if item.str("taskStatus") != "ready" {
			continue
		}
		if s.host.Options != nil && !s.host.Options().Enabled {
			return
		}
		f := Flags{"task": item.str("taskId"), "run": item.str("runId"), "role": item.str("role"), "agent": item.str("provider"), "model": item.str("model"), "effort": item.str("effort"), "worktree": item.str("worktree"), "review-of": item.str("reviewOf"), "previous-dispatch": item.str("previousDispatch"), "retry-of": item.str("retryOf")}
		var previous Record
		if ref := item.str("previousDispatch"); ref != "" {
			previous, err = one(s.db, "SELECT * FROM orch_dispatches WHERE id=? AND runId=?", ref, item.str("runId"))
			if err != nil {
				_, _ = s.db.Exec("UPDATE orch_team_queue SET requested=0,reason=? WHERE taskId=?", err.Error(), item.str("taskId"))
				continue
			}
		}
		internalRole := item.str("role")
		_, err = s.startAs(ctx, item.str("runId"), item.str("coordinator"), f, previous, internalRole)
		if err != nil {
			if failure, ok := err.(*Failure); ok && (failure.Code == "worker_limit" || failure.Code == "checkout_busy") {
				break
			}
			_, _ = s.db.Exec("UPDATE orch_team_queue SET requested=0,reason=? WHERE taskId=?", err.Error(), item.str("taskId"))
			continue
		}
	}
}
