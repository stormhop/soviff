package orchestration

import (
	"context"
	"database/sql"
	"time"
)

func (s *Service) Recover() error {
	tx, e := s.db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	workers, e := records(tx, "SELECT d.*,r.coordinator FROM orch_dispatches d JOIN orch_runs r ON r.id=d.runId WHERE d.status IN ('running','starting','stopping')")
	if e != nil {
		return e
	}
	for _, d := range workers {
		if _, e = tx.Exec("UPDATE orch_dispatches SET status='lost' WHERE id=?", d.str("id")); e != nil {
			return e
		}
		if _, e = tx.Exec("UPDATE orch_tasks SET status='ready' WHERE id=? AND status='dispatched'", d.str("taskId")); e != nil {
			return e
		}
		if _, e = insertMail(tx, d.str("runId"), d.str("threadId"), d.str("coordinator"), "escalation", "Worker connection lost", "Soviff restarted before this worker reported. Inspect the dispatch before taking further action.", d.str("taskId"), d.str("id"), "lost", ""); e != nil {
			return e
		}
	}
	interrupted, err := records(tx, "SELECT p.runId,tr.threadId FROM orch_team_plan p JOIN orch_team_runs tr USING(runId) WHERE p.assigning=1 AND tr.stopped=0")
	if err != nil {
		return err
	}
	for _, row := range interrupted {
		if _, e = tx.Exec("UPDATE orch_team_plan SET assigning=0 WHERE runId=?", row.str("runId")); e != nil {
			return e
		}
		if e = finalizeTeam(tx, row.str("runId"), row.str("threadId")); e != nil {
			return e
		}
	}
	return tx.Commit()
}
func (s *Service) RetryMail(ctx context.Context) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	attempts := map[string]int{}
	for {
		if s.host.Options().Enabled {
			msgs, e := records(s.db, "SELECT id FROM orch_messages WHERE deliveredAt IS NULL AND readAt IS NULL ORDER BY rowid LIMIT 128")
			if e == nil {
				for _, m := range msgs {
					if ctx.Err() != nil {
						return
					}
					msgID := m.str("id")
					if attempts[msgID] >= 30 {
						continue
					}
					if err := s.deliver(msgID, false); err != nil {
						attempts[msgID]++
					} else {
						delete(attempts, msgID)
					}
				}
			}
		}
		s.releaseFinishedWorkers(time.Now())
		s.pumpTeamQueue(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
func (s *Service) releaseFinishedWorkers(at time.Time) {
	autoClose := s.host.Options().AutoClose
	s.closeAfter.Range(func(key, value any) bool {
		if at.Before(value.(time.Time)) {
			return true
		}
		s.workerClose.Lock()
		defer s.workerClose.Unlock()
		if !s.closeAfter.CompareAndDelete(key, value) || !autoClose {
			return true
		}
		id := key.(string)
		row, err := one(s.db, `SELECT d.threadId FROM orch_dispatches d WHERE d.id=? AND d.keepOpen=0 AND d.releasedAt IS NULL AND d.status IN ('succeeded','failed')
			AND NOT EXISTS(SELECT 1 FROM orch_dispatches newer WHERE newer.threadId=d.threadId AND newer.rowid>d.rowid)`, id)
		if err == nil && s.host.Release(row.str("threadId")) == nil {
			_, _ = s.db.Exec("UPDATE orch_dispatches SET releasedAt=? WHERE id=?", now(), id)
			if s.host.Changed != nil {
				s.host.Changed()
			}
		}
		return true
	})
}

func refreshTasks(tx *sql.Tx, run string) error {
	_, e := tx.Exec(`UPDATE orch_tasks AS child SET status='ready' WHERE child.runId=? AND child.status='pending'
		AND NOT EXISTS(
			SELECT 1 FROM json_each(child.deps) j LEFT JOIN orch_tasks p ON p.id=j.value
			LEFT JOIN orch_team_runs tr ON tr.runId=p.runId
			WHERE p.status IS NULL OR p.status!='completed' OR
			(tr.runId IS NOT NULL AND json_extract(tr.teamJSON,'$.review') IS NOT NULL
			 AND COALESCE(json_extract(tr.teamJSON,'$.finalReview'),0)=0
			 AND NOT EXISTS(SELECT 1 FROM orch_dispatches rd JOIN orch_team_dispatches rt ON rt.dispatchId=rd.id
			 WHERE rd.taskId=p.id AND rt.role='research' AND rd.status='succeeded')
			 AND NOT EXISTS(
				SELECT 1 FROM orch_team_dispatches verdict
				JOIN orch_dispatches review ON review.id=verdict.dispatchId
				JOIN orch_dispatches impl ON impl.id=verdict.reviewOf
				WHERE impl.taskId=p.id AND verdict.role='review' AND verdict.verdict='approved'
				AND impl.rowid=(SELECT max(latest.rowid) FROM orch_dispatches latest JOIN orch_team_dispatches latestRole ON latestRole.dispatchId=latest.id WHERE latest.taskId=p.id AND latestRole.role='implementation')
			))
		)`, run)
	return e
}
