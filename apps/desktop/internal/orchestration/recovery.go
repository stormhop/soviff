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
		if _, e = tx.Exec("UPDATE orch_tasks SET status='blocked' WHERE id=?", d.str("taskId")); e != nil {
			return e
		}
		if _, e = insertMail(tx, d.str("runId"), d.str("threadId"), d.str("coordinator"), "escalation", "Worker connection lost", "Hunklo restarted before this worker reported. Inspect the dispatch before taking further action.", d.str("taskId"), d.str("id"), "lost", ""); e != nil {
			return e
		}
	}
	return tx.Commit()
}
func (s *Service) RetryMail(ctx context.Context) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		if s.host.Options().Enabled {
			msgs, e := records(s.db, "SELECT id FROM orch_messages WHERE deliveredAt IS NULL AND readAt IS NULL ORDER BY rowid LIMIT 128")
			if e == nil {
				for _, m := range msgs {
					if ctx.Err() != nil {
						return
					}
					s.deliver(m.str("id"), false)
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
func refreshTasks(tx *sql.Tx, run string) error {
	_, e := tx.Exec(`UPDATE orch_tasks AS child SET status='ready' WHERE child.runId=? AND child.status='pending' AND NOT EXISTS(SELECT 1 FROM json_each(child.deps) j LEFT JOIN orch_tasks p ON p.id=j.value WHERE p.status IS NULL OR p.status!='completed')`, run)
	return e
}
