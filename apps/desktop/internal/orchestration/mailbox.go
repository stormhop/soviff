package orchestration

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

func insertMail(tx *sql.Tx, run, from, to, kind, subject, body, task, dispatch, reason, reply string) (string, error) {
	message := id("mail")
	_, err := tx.Exec("INSERT INTO orch_messages(id,runId,sender,recipient,type,subject,body,taskId,dispatchId,stopReason,replyTo) VALUES(?,?,?,?,?,?,?,?,?,?,?)", message, run, from, to, kind, subject, body, task, dispatch, reason, reply)
	if err == nil && (kind == "worker_done" || kind == "status" || kind == "handoff" || kind == "escalation" && reason != "permission") {
		_, err = tx.Exec("UPDATE orch_messages SET deliveredAt=?,readAt=? WHERE id=? AND EXISTS(SELECT 1 FROM orch_team_runs WHERE runId=? AND threadId=?)", now(), now(), message, run, to)
	}
	return message, err
}
func mailEnvelope(m Record) string {
	envelope := fmt.Sprintf("[Soviff mail · %s] %s\nFrom: %s · Run: %s · Message: %s · Dispatch: %s\n\n%s", m.str("type"), m.str("subject"), m.str("sender"), m.str("runId"), m.str("id"), m.str("dispatchId"), m.str("body"))
	if len(envelope) > 64000 {
		envelope = fmt.Sprintf("[Soviff mail · %s] Message exceeds the chat limit\nMessage: %s · Run soviff orchestration check --run %s", m.str("type"), m.str("id"), m.str("runId"))
	}
	return strings.TrimSpace(envelope)
}
func (s *Service) deliver(message string, interrupt bool) error {
	s.delivery.Lock()
	defer s.delivery.Unlock()
	m, err := one(s.db, "SELECT * FROM orch_messages WHERE id=?", message)
	if err != nil {
		return err
	}
	if m["deliveredAt"] != nil {
		return nil
	}
	if m.str("type") == "team_result" {
		if s.host.Busy != nil && s.host.Busy(m.str("recipient")) {
			return nil
		}
		if _, err = one(s.db, finishedTeam, m.str("runId")); err != nil {
			if _, stale := one(s.db, "SELECT runId FROM orch_team_runs WHERE threadId=? AND stopped=0 AND runId=? AND rowid=(SELECT max(rowid) FROM orch_team_runs WHERE threadId=?)", m.str("recipient"), m.str("runId"), m.str("recipient")); stale != nil {
				if failure, ok := stale.(*Failure); ok && failure.Code == "not_found" {
					_, err = s.db.Exec("UPDATE orch_messages SET readAt=?,deliveredAt=? WHERE id=?", now(), now(), message)
					return err
				}
			}
			return nil
		}
	}
	envelope := mailEnvelope(m)
	if s.host.Delivered == nil || !s.host.Delivered(m.str("recipient"), envelope) {
		if err = s.host.Deliver(m.str("recipient"), envelope, interrupt); err != nil {
			return err
		}
	}
	_, err = s.db.Exec("UPDATE orch_messages SET deliveredAt=? WHERE id=?", now(), message)
	return err
}
func (s *Service) send(ctx context.Context, cmd, caller string, run Record, f Flags) (Record, error) {
	runID := run.str("id")
	coordinator := run.str("coordinator")
	kind := first(f["type"], "status")
	to := f["to"]
	subject := f["subject"]
	body := f["body"]
	reply := ""
	if cmd == "ask" {
		kind = "question"
		subject = f["question"]
		body = first(f["options"], subject)
		to = "coordinator"
	}
	if cmd == "reply" {
		kind = "reply"
		reply = f["id"]
	}
	if !slices.Contains([]string{"status", "question", "handoff", "worker_done", "reply"}, kind) || (kind == "reply" && cmd != "reply") {
		return nil, errors.New("Invalid message type")
	}
	if f["verdict"] != "" && kind != "worker_done" {
		return nil, errors.New("A review verdict is only valid on worker_done")
	}
	if strings.TrimSpace(body) == "" {
		return nil, errors.New("A message body is required")
	}
	var teamDispatch Record
	var resultFingerprint string
	if kind == "worker_done" && caller != coordinator {
		var lookupError error
		teamDispatch, lookupError = one(s.db, `SELECT d.*,d.workspaceId AS dispatchWorkspace,td.role,td.reviewOf,td.fingerprintBefore,td.fingerprintResult,td.verdict AS priorVerdict,td.superseded, json_type(tr.teamJSON,'$.review') AS reviewType
			FROM orch_dispatches d JOIN orch_team_dispatches td ON td.dispatchId=d.id JOIN orch_team_runs tr ON tr.runId=d.runId
   WHERE d.id=? AND d.threadId=? AND d.runId=?`, f["dispatch-id"], caller, runID)
		if lookupError != nil {
			if missing, ok := lookupError.(*Failure); !ok || missing.Code != "not_found" {
				return nil, lookupError
			}
		}
		if teamDispatch != nil {
			role := teamDispatch.str("role")
			if role == "review" {
				if superseded, _ := teamDispatch["superseded"].(bool); superseded {
					return nil, Fail("review_superseded", "This review was superseded by a newer implementation attempt")
				}
				if outcome := f["outcome"]; outcome == "succeeded" && !slices.Contains([]string{"approved", "changes_requested"}, f["verdict"]) {
					return nil, Fail("verdict_required", "A review report must include --verdict approved or changes_requested")
				}
				if f["outcome"] == "failed" && f["verdict"] != "" {
					return nil, Fail("verdict_invalid", "A failed review cannot submit a verdict")
				}
				if f["verdict"] != "" {
					latest, e := one(s.db, `SELECT d.id FROM orch_dispatches d JOIN orch_team_dispatches td ON td.dispatchId=d.id
						WHERE d.taskId=(SELECT taskId FROM orch_dispatches WHERE id=?) AND td.role='implementation'
						ORDER BY d.rowid DESC LIMIT 1`, teamDispatch.str("reviewOf"))
					if e != nil || latest.str("id") != teamDispatch.str("reviewOf") {
						return nil, Fail("review_stale", "This review is not for the latest implementation attempt")
					}
					impl, e := one(s.db, "SELECT fingerprintResult FROM orch_team_dispatches WHERE dispatchId=? AND role='implementation'", teamDispatch.str("reviewOf"))
					if e != nil {
						return nil, e
					}
					if s.host.Fingerprint == nil {
						return nil, Fail("fingerprint_unavailable", "Cannot verify the implementation version under review")
					}
					resultFingerprint, e = s.host.Fingerprint(teamDispatch.str("dispatchWorkspace"))
					if e != nil || impl.str("fingerprintResult") == "" || workingTree(resultFingerprint) != workingTree(impl.str("fingerprintResult")) {
						return nil, Fail("review_stale", reviewOutdated)
					}
				}
			} else if role == "implementation" || role == "research" {
				if f["verdict"] != "" {
					return nil, Fail("verdict_invalid", "Only the assigned reviewer can submit a verdict")
				}
				if role == "implementation" && f["outcome"] == "succeeded" && teamDispatch.str("reviewType") == "object" {
					if s.host.Fingerprint == nil {
						return nil, Fail("fingerprint_unavailable", "Cannot verify implementation")
					}
					var fingerprintErr error
					resultFingerprint, fingerprintErr = s.host.Fingerprint(teamDispatch.str("dispatchWorkspace"))
					if fingerprintErr != nil || resultFingerprint == "" {
						return nil, Fail("fingerprint_unavailable", "Cannot capture the implementation version for review")
					}
				}
			}
		}
	}
	if f["verdict"] != "" && teamDispatch == nil {
		return nil, Fail("verdict_invalid", "Only a team reviewer can submit a verdict")
	}
	tx, e := s.db.Begin()
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	var dispatch, task, recipient string
	if caller != coordinator {
		d, err := one(tx, "SELECT * FROM orch_dispatches WHERE threadId=? AND runId=? AND status='running' ORDER BY rowid DESC LIMIT 1", caller, runID)
		if err != nil {
			return nil, Fail("dispatch_inactive", "Your dispatch is no longer active")
		}
		dispatch = d.str("id")
		task = d.str("taskId")
	}
	if reply != "" {
		m, err := one(tx, "SELECT * FROM orch_messages WHERE id=? AND recipient=? AND runId=?", reply, caller, runID)
		if err != nil {
			return nil, err
		}
		if m.str("type") != "question" {
			return nil, errors.New("Only a question accepts a reply")
		}
		var n int
		if err = tx.QueryRow("SELECT count(*) FROM orch_messages WHERE replyTo=?", reply).Scan(&n); err != nil {
			return nil, err
		}
		if n != 0 {
			return nil, Fail("answer_conflict", "The question already has an answer")
		}
		recipient = m.str("sender")
		dispatch = m.str("dispatchId")
		task = m.str("taskId")
		subject = "Re: " + m.str("subject")
	} else if to == "coordinator" && caller != coordinator {
		recipient = coordinator
	} else if target, ok := strings.CutPrefix(to, "dispatch:"); ok && caller == coordinator {
		d, err := one(tx, "SELECT * FROM orch_dispatches WHERE id=? AND runId=?", target, runID)
		if err != nil {
			return nil, err
		}
		if d.str("status") != "running" {
			if !slices.Contains([]string{"succeeded", "failed", "stopped", "abandoned", "lost"}, d.str("status")) {
				return nil, Fail("dispatch_inactive", "Dispatch is not available for follow-up")
			}
			tx.Rollback()
			return s.start(ctx, runID, caller, Flags{"spec": body, "task-title": subject, "worktree": d.str("workspaceId"), "agent": d.str("agent")}, d)
		}
		recipient = d.str("threadId")
		dispatch = target
		task = d.str("taskId")
	} else {
		return nil, errors.New("Invalid recipient for this caller")
	}
	if kind == "worker_done" {
		if caller == coordinator || recipient != coordinator || f["dispatch-id"] != dispatch || f["task-id"] != task {
			return nil, Fail("invalid_caller", "Report requires your Task and Dispatch IDs")
		}
		outcome := f["outcome"]
		if outcome != "succeeded" && outcome != "failed" {
			return nil, errors.New("Expected outcome succeeded or failed")
		}
		status := "completed"
		if outcome == "failed" {
			status = "failed"
		}
		if _, e = tx.Exec("UPDATE orch_dispatches SET status=? WHERE id=?", outcome, dispatch); e != nil {
			return nil, e
		}
		if teamDispatch != nil {
			role := teamDispatch.str("role")
			if _, e = tx.Exec("UPDATE orch_team_dispatches SET fingerprintResult=?,report=? WHERE dispatchId=?", resultFingerprint, body, dispatch); e != nil {
				return nil, e
			}
			if role == "review" && outcome == "succeeded" {
				latest, latestErr := one(tx, `SELECT d.id FROM orch_dispatches d JOIN orch_team_dispatches td ON td.dispatchId=d.id
					WHERE d.taskId=(SELECT taskId FROM orch_dispatches WHERE id=?) AND td.role='implementation'
					ORDER BY d.rowid DESC LIMIT 1`, teamDispatch.str("reviewOf"))
				if latestErr != nil || latest.str("id") != teamDispatch.str("reviewOf") {
					return nil, Fail("review_stale", "This review is not for the latest implementation attempt")
				}
				var superseded int64
				if e = tx.QueryRow("SELECT superseded FROM orch_team_dispatches WHERE dispatchId=?", dispatch).Scan(&superseded); e != nil {
					return nil, e
				}
				if superseded != 0 {
					return nil, Fail("review_superseded", "This review was superseded by a newer implementation attempt")
				}
				implementationTask, taskErr := one(tx, "SELECT taskId FROM orch_dispatches WHERE id=? AND runId=?", teamDispatch.str("reviewOf"), runID)
				if taskErr != nil {
					return nil, taskErr
				}
				verdictResult, verdictErr := tx.Exec("UPDATE orch_team_dispatches SET verdict=? WHERE dispatchId=? AND verdict=''", f["verdict"], dispatch)
				if verdictErr != nil {
					return nil, verdictErr
				}
				if verdictAffected, verdictErr := verdictResult.RowsAffected(); verdictErr != nil || verdictAffected != 1 {
					return nil, Fail("verdict_conflict", "This review verdict was already recorded")
				}
				if _, e = tx.Exec("UPDATE orch_tasks SET status='completed',result=? WHERE id=?", body, task); e != nil {
					return nil, e
				}
				if f["verdict"] == "approved" {
					if e = affected(tx.Exec("UPDATE orch_tasks SET status='completed' WHERE id=? AND status='blocked'", implementationTask.str("taskId"))); e != nil {
						return nil, e
					}
				}
				body = "Review verdict: " + f["verdict"] + "\n" + body
			} else if role == "implementation" && outcome == "succeeded" {
				teamRow, teamErr := one(tx, "SELECT teamJSON,workspaceId FROM orch_team_runs WHERE runId=?", runID)
				if teamErr != nil {
					return nil, teamErr
				}
				team, teamErr := snapshotTeam(teamRow.str("teamJSON"))
				if teamErr != nil {
					return nil, teamErr
				}
				implStatus := status
				if team.Review != nil && !team.FinalReview {
					implStatus = "blocked"
				}
				if _, e = tx.Exec("UPDATE orch_tasks SET status=?,result=? WHERE id=?", implStatus, body, task); e != nil {
					return nil, e
				}
				if team.Review != nil && !team.FinalReview {
					if e = queueReview(tx, runID, dispatch, team.Review, false); e != nil {
						return nil, e
					}
				}
			} else if _, e = tx.Exec("UPDATE orch_tasks SET status=?,result=? WHERE id=?", status, body, task); e != nil {
				return nil, e
			}
		} else if _, e = tx.Exec("UPDATE orch_tasks SET status=?,result=? WHERE id=?", status, body, task); e != nil {
			return nil, e
		}
	}
	if files := f["files-modified"]; files != "" {
		body += "\nFiles modified: " + files
	}
	msg, e := insertMail(tx, runID, caller, recipient, kind, subject, body, task, dispatch, "", reply)
	if e != nil {
		return nil, e
	}
	if kind == "worker_done" {
		if e = refreshTasks(tx, runID); e != nil {
			return nil, e
		}
		if teamDispatch != nil && f["outcome"] == "succeeded" {
			if e = finalizeTeam(tx, runID, coordinator); e != nil {
				return nil, e
			}
		}
	}
	if e = tx.Commit(); e != nil {
		return nil, e
	}
	if kind == "worker_done" && teamDispatch != nil {
		if teamDispatch.str("role") == "research" && f["outcome"] == "succeeded" && s.host.Research != nil {
			writer, err := one(s.db, `SELECT d.threadId,m.turnId FROM orch_dispatches d JOIN orch_team_dispatches td ON d.id=td.dispatchId
 JOIN orch_team_turns m ON m.dispatchId=d.id WHERE d.runId=? AND d.status='running' AND td.role='implementation'
 ORDER BY m.rowid DESC LIMIT 1`, runID)
			if err == nil {
				s.host.Research(writer.str("threadId"), writer.str("turnId"), clippedEvidence(body, 5000))
			}
		}
		s.pumpTeamQueue(ctx)
		s.DeliverTeamResult(coordinator)
	}

	receipt := Record{"messageId": msg, "dispatchId": dispatch, "taskId": task}
	if e = s.deliver(msg, f["interrupt"] == "true"); e != nil {
		receipt["delivery"] = "pending"
		receipt["detail"] = e.Error()
	} else {
		receipt["delivery"] = "accepted"
	}
	if cmd == "ask" && f["wait"] == "true" && receipt["delivery"] == "accepted" {
		waitTimeout := 10 * time.Minute
		deadline := time.NewTimer(waitTimeout)
		defer deadline.Stop()
		ticker := time.NewTicker(150 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return receipt, ctx.Err()
			case <-deadline.C:
				receipt["timedOut"] = true
				return receipt, Fail("timeout", "Timed out waiting for coordinator answer")
			case <-ticker.C:
				r, err := one(s.db, "SELECT body FROM orch_messages WHERE replyTo=?", msg)
				if err == nil {
					receipt["answer"] = r.str("body")
					return receipt, nil
				}
			}
		}
	}
	return receipt, nil
}
func (s *Service) inbox(cmd, run, caller string, limit int) (any, error) {
	tx, e := s.db.Begin()
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	query := "SELECT * FROM orch_messages WHERE runId=? AND recipient=? AND type!='team_result'"
	if cmd == "check" {
		query += " AND readAt IS NULL ORDER BY rowid"
	} else {
		query += " ORDER BY rowid DESC"
	}
	rows, e := records(tx, query+" LIMIT ?", run, caller, limit)
	if e != nil {
		return nil, e
	}
	if cmd == "check" {
		for _, m := range rows {
			if _, e = tx.Exec("UPDATE orch_messages SET readAt=? WHERE id=?", now(), m.str("id")); e != nil {
				return nil, e
			}
		}
	}
	return rows, tx.Commit()
}
func (s *Service) gate(cmd, run, caller, coordinator string, f Flags) (Record, error) {
	if cmd != "gate-create" && caller != coordinator {
		return nil, Fail("invalid_caller", "Only the coordinator can resolve decision gates")
	}
	tx, e := s.db.Begin()
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	if cmd == "gate-create" {
		task := f["task"]
		var assigned bool
		if e = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM orch_dispatches d JOIN orch_team_dispatches td ON td.dispatchId=d.id WHERE d.taskId=? AND d.runId=?)`, task, run).Scan(&assigned); e != nil {
			return nil, e
		}
		if assigned {
			return nil, Fail("team_task_managed", "Review and retry decisions are managed by the team panel")
		}
		if strings.TrimSpace(f["question"]) == "" {
			return nil, errors.New("A gate requires a question")
		}
		result, e := tx.Exec("UPDATE orch_tasks SET status='blocked' WHERE runId=? AND id=? AND status IN ('ready','pending','blocked')", run, task)
		if affected(result, e) != nil {
			return nil, Fail("task_not_startable", "A gate requires an unsettled task without an active worker")
		}
		gate := id("gate")
		if _, e = tx.Exec("INSERT INTO orch_gates(id,runId,taskId,question,options) VALUES(?,?,?,?,?)", gate, run, task, f["question"], f["options"]); e != nil {
			return nil, e
		}
		return Record{"gateId": gate, "taskId": task, "status": "pending"}, tx.Commit()
	}
	row, e := one(tx, "SELECT * FROM orch_gates WHERE runId=? AND id=?", run, f["id"])
	if e != nil {
		return nil, e
	}
	answer := strings.TrimSpace(f["resolution"])
	if answer == "" {
		return nil, errors.New("A resolution is required")
	}
	if row["resolution"] != nil && row.str("resolution") != answer {
		return nil, Fail("answer_conflict", "Gate already resolved: "+row.str("resolution"))
	}
	if row["resolution"] == nil {
		if _, e = tx.Exec("UPDATE orch_gates SET resolution=? WHERE id=?", answer, f["id"]); e != nil {
			return nil, e
		}
		if _, e = tx.Exec("UPDATE orch_tasks SET status='pending' WHERE id=? AND status='blocked' AND NOT EXISTS(SELECT 1 FROM orch_gates WHERE taskId=? AND resolution IS NULL)", row.str("taskId"), row.str("taskId")); e != nil {
			return nil, e
		}
		if e = refreshTasks(tx, run); e != nil {
			return nil, e
		}
	}
	return Record{"gateId": f["id"], "resolution": answer, "taskId": row.str("taskId"), "status": "resolved"}, tx.Commit()
}
func (s *Service) describeWorker(d Record, current bool) {
	d["liveness"] = "unverifiable"
	if current && d.str("threadId") != "" && d.str("status") != "lost" && s.host.Liveness != nil {
		d["liveness"] = s.host.Liveness(d.str("threadId"))
	}
	switch d.str("status") {
	case "starting", "running":
		d["next"] = "End your turn. Soviff wakes you when mail arrives."
	case "lost", "stopping":
		d["next"] = "Inspect worker-read and the mailbox before taking further action."
	default:
		d["next"] = "Review the task result and the worker report."
	}
}
func (s *Service) worker(cmd, caller string, run Record, f Flags, limit int) (any, error) {
	query := "SELECT * FROM orch_dispatches WHERE runId=? AND id=?"
	key := f["dispatch"]
	if cmd == "dispatch-show" {
		query = "SELECT * FROM orch_dispatches WHERE runId=? AND taskId=? ORDER BY rowid DESC LIMIT 1"
		key = f["task"]
	}
	d, e := one(s.db, query, run.str("id"), key)
	if e != nil {
		return nil, e
	}
	thread := d.str("threadId")
	dispatch := d.str("id")
	if caller != run.str("coordinator") && thread != caller {
		return nil, Fail("invalid_caller", "Dispatch belongs to another worker")
	}
	switch cmd {
	case "worker-show":
		var newest string
		if err := s.db.QueryRow("SELECT id FROM orch_dispatches WHERE threadId=? ORDER BY rowid DESC LIMIT 1", thread).Scan(&newest); err != nil {
			return nil, err
		}
		s.describeWorker(d, newest == dispatch)
		return d, nil
	case "dispatch-show":
		if f["preamble"] != "" {
			t, err := one(s.db, "SELECT spec FROM orch_tasks WHERE id=?", d.str("taskId"))
			if err != nil {
				return nil, err
			}
			role, roleErr := one(s.db, "SELECT role FROM orch_team_dispatches WHERE dispatchId=?", dispatch)
			teamRole := "worker"
			if roleErr == nil {
				teamRole = role.str("role")
			}
			d["preamble"] = preamble(d.str("taskId"), dispatch, t.str("spec"), teamRole)
		}
	case "worker-read":
		return s.host.Inspect(thread, limit)
	case "worker-keep-open":
		s.workerClose.Lock()
		defer s.workerClose.Unlock()
		res, err := s.db.Exec("UPDATE orch_dispatches SET keepOpen=1 WHERE id=? AND releasedAt IS NULL", dispatch)
		if e = affected(res, err); e == nil {
			s.closeAfter.Delete(dispatch)
		}
	case "worker-stop", "worker-abandon":
		if d.str("status") != "running" && !(cmd == "worker-abandon" && d.str("status") == "lost") {
			return nil, Fail("dispatch_inactive", "Dispatch is not running")
		}
		if cmd == "worker-stop" {
			if result, err := s.db.Exec("UPDATE orch_dispatches SET status='stopping' WHERE id=? AND status='running'", dispatch); affected(result, err) != nil {
				return nil, Fail("dispatch_inactive", "Dispatch changed")
			}
			if e = s.host.Stop(thread); e != nil {
				result, err := s.db.Exec("UPDATE orch_dispatches SET status='running' WHERE id=? AND status='stopping'", dispatch)
				if err != nil {
					return nil, err
				}
				if affected(result, nil) == nil {
					return nil, Fail("stop_unknown", e.Error())
				}
			}
			current, err := one(s.db, "SELECT * FROM orch_dispatches WHERE id=?", dispatch)
			if err != nil || current.str("status") == "stopped" {
				return current, err
			}
			e = nil
		}
		tx, err := s.db.Begin()
		if err != nil {
			return nil, err
		}
		defer tx.Rollback()
		dispatchState, taskState := "abandoned", "blocked"
		if cmd == "worker-stop" {
			dispatchState, taskState = "stopped", "ready"
		}
		if res, err := tx.Exec("UPDATE orch_dispatches SET status=? WHERE id=? AND status IN ('running','stopping','lost')", dispatchState, dispatch); affected(res, err) != nil {
			return nil, Fail("dispatch_inactive", "Dispatch changed")
		}
		if _, err = tx.Exec("UPDATE orch_tasks SET status=? WHERE id=?", taskState, d.str("taskId")); err != nil {
			return nil, err
		}
		e = tx.Commit()
	case "worker-release":
		s.workerClose.Lock()
		defer s.workerClose.Unlock()
		if !slices.Contains([]string{"succeeded", "failed", "stopped", "abandoned", "lost"}, d.str("status")) {
			return nil, Fail("dispatch_inactive", "Settle the dispatch before release")
		}
		var current bool
		if err := s.db.QueryRow("SELECT NOT EXISTS(SELECT 1 FROM orch_dispatches WHERE threadId=? AND rowid>(SELECT rowid FROM orch_dispatches WHERE id=?))", thread, dispatch).Scan(&current); err != nil {
			return nil, err
		}
		if !current {
			return nil, Fail("dispatch_inactive", "The chat now belongs to a newer dispatch")
		}
		if e = s.host.Release(thread); e == nil {
			s.closeAfter.Delete(dispatch)
			_, e = s.db.Exec("UPDATE orch_dispatches SET releasedAt=? WHERE id=?", now(), dispatch)
		}
	case "approve", "deny":
		if cmd == "approve" && !s.host.Options().Approve {
			return nil, Fail("permission", "Coordinator approval is disabled")
		}
		if d.str("status") != "running" {
			return nil, Fail("dispatch_inactive", "Dispatch is not running")
		}
		if strings.TrimSpace(f["reason"]) == "" {
			return nil, errors.New("An approval reason is required")
		}
		e = s.host.Approve(thread, f["prompt"], cmd)
		if e == nil {
			tx, err := s.db.Begin()
			if err != nil {
				return nil, err
			}
			defer tx.Rollback()
			msg, err := insertMail(tx, run.str("id"), caller, thread, "status", "Permission decision: "+cmd, f["reason"], d.str("taskId"), dispatch, "", "")
			if err != nil {
				return nil, err
			}
			ts := now()
			if _, err = tx.Exec("UPDATE orch_messages SET deliveredAt=?, readAt=? WHERE id=?", ts, ts, msg); err != nil {
				return nil, err
			}
			if err = tx.Commit(); err != nil {
				return nil, err
			}
			d["reasonMessageId"] = msg
			d["approvalId"] = f["prompt"]
			if s.host.Changed != nil {
				s.host.Changed()
			}
			return d, nil
		}
	}
	if e != nil {
		return nil, e
	}
	if cmd == "dispatch-show" {
		return d, nil
	}
	return one(s.db, "SELECT * FROM orch_dispatches WHERE id=?", dispatch)
}
func (s *Service) settleStoppedWorker(d Record) {
	tx, err := s.db.Begin()
	if err != nil {
		return
	}
	defer tx.Rollback()
	result, err := tx.Exec("UPDATE orch_dispatches SET status='stopped' WHERE id=? AND status='stopping'", d.str("id"))
	if affected(result, err) != nil {
		return
	}
	if _, err = tx.Exec(`UPDATE orch_tasks SET
 result=CASE WHEN EXISTS(SELECT 1 FROM orch_team_runs WHERE runId=orch_tasks.runId AND stopped=1) THEN 'Team stopped' ELSE result END,
 status=CASE WHEN EXISTS(SELECT 1 FROM orch_team_runs WHERE runId=orch_tasks.runId AND stopped=1) THEN 'stopped' ELSE 'ready' END
 WHERE id=? AND status='dispatched'`, d.str("taskId")); err != nil || tx.Commit() != nil {
		return
	}
	if s.host.Changed != nil {
		s.host.Changed()
	}
}

func (s *Service) WorkerEvent(thread, reason, detail string) {
	allowCoordinator := reason == "permission" && s.host.Options != nil && s.host.Options().Approve
	tx, e := s.db.Begin()
	if e != nil {
		return
	}
	defer tx.Rollback()
	d, e := one(tx, "SELECT d.*,r.coordinator,td.role FROM orch_dispatches d LEFT JOIN orch_team_dispatches td ON td.dispatchId=d.id JOIN orch_runs r ON r.id=d.runId WHERE d.threadId=? ORDER BY d.rowid DESC LIMIT 1", thread)
	if e != nil {
		return
	}
	if d.str("status") == "stopping" && reason != "permission" {
		tx.Rollback()
		s.settleStoppedWorker(d)
		return
	}
	if d.str("status") != "running" {
		tx.Rollback()
		if reason == "idle" && (d.str("status") == "succeeded" || d.str("status") == "failed") && d["keepOpen"] != true && d["releasedAt"] == nil {
			s.closeAfter.Store(d.str("id"), time.Now().Add(2*time.Minute))
		}
		return
	}
	if d.str("role") != "" && (reason == "idle" || reason == "permission" && !allowCoordinator) {
		tx.Rollback()
		if s.host.Changed != nil {
			s.host.Changed()
		}
		return
	}
	if reason == "idle" {
		var reported bool
		if e = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM orch_messages WHERE dispatchId=? AND sender=? AND stopReason='finished'
			AND rowid>COALESCE((SELECT max(rowid) FROM orch_messages WHERE dispatchId=? AND recipient=?),0))`, d.str("id"), thread, d.str("id"), thread).Scan(&reported); e != nil || reported {
			tx.Rollback()
			if s.host.Changed != nil {
				s.host.Changed()
			}
			return
		}
		body := "The worker ended its turn without sending worker_done. If it is idle on purpose, leave it: its later idle turns are not reported until you write to it."
		if detail = strings.TrimSpace(detail); detail != "" {
			body += "\n\nLast output:\n" + detail
		}
		msg, e := insertMail(tx, d.str("runId"), thread, d.str("coordinator"), "escalation", "Worker finished its turn without a report", body, d.str("taskId"), d.str("id"), "finished", "")
		if e == nil && tx.Commit() == nil {
			s.deliver(msg, false)
			if s.host.Changed != nil {
				s.host.Changed()
			}
		}
		return
	}
	if reason != "permission" {
		if _, e = tx.Exec("UPDATE orch_team_dispatches SET reason=? WHERE dispatchId=?", detail, d.str("id")); e != nil {
			return
		}
		dispatchStatus, taskStatus := "failed", "ready"
		if reason == "lost" {
			dispatchStatus, taskStatus = "lost", "ready"
		} else if reason == "stopped" {
			dispatchStatus, taskStatus = "stopped", "ready"
		}
		if _, e = tx.Exec("UPDATE orch_dispatches SET status=? WHERE id=?", dispatchStatus, d.str("id")); e != nil {
			return
		}
		if _, e = tx.Exec("UPDATE orch_tasks SET status=? WHERE id=?", taskStatus, d.str("taskId")); e != nil {
			return
		}
	}
	msg, e := insertMail(tx, d.str("runId"), thread, d.str("coordinator"), "escalation", "Worker needs attention", reason+": "+detail, d.str("taskId"), d.str("id"), reason, "")
	if e == nil && tx.Commit() == nil {
		s.deliver(msg, false)
		if s.host.Changed != nil {
			s.host.Changed()
		}
	}
}
