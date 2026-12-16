package store

import (
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type teamBinding struct {
	Team     *model.Team `json:"team"`
	Role     string      `json:"role"`
	ParentID string      `json:"parentId,omitempty"`
}

func ensureTeamSchema(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, column := range []struct{ table, name, definition, fill string }{
		{"orch_team_dispatches", "spec", "TEXT NOT NULL DEFAULT ''", `UPDATE orch_team_dispatches AS td SET spec = t.spec
			FROM orch_dispatches d JOIN orch_tasks t ON t.id = d.taskId WHERE td.dispatchId = d.id`},
		{"orch_team_dispatches", "report", "TEXT NOT NULL DEFAULT ''", `UPDATE orch_team_dispatches AS td SET report = COALESCE(
			(SELECT body FROM orch_messages WHERE dispatchId = td.dispatchId AND type = 'worker_done' ORDER BY rowid DESC LIMIT 1),
			(SELECT t.result FROM orch_dispatches d JOIN orch_tasks t ON t.id = d.taskId WHERE d.id = td.dispatchId
				AND d.rowid = (SELECT max(rowid) FROM orch_dispatches WHERE taskId = t.id)), '')`},
		{"orch_team_dispatches", "superseded", "BOOLEAN NOT NULL DEFAULT 0", ""},
		{"orch_team_dispatches", "supersededBy", "TEXT NOT NULL DEFAULT ''", ""},
		{"orch_team_queue", "previousDispatch", "TEXT NOT NULL DEFAULT ''", ""},
		{"orch_team_queue", "retryOf", "TEXT NOT NULL DEFAULT ''", ""},
	} {
		var exists bool
		if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_table_info(?) WHERE name = ?)", column.table, column.name).Scan(&exists); err != nil {
			return err
		}
		if exists {
			continue
		}
		if _, err = tx.Exec("ALTER TABLE " + column.table + " ADD COLUMN " + column.name + " " + column.definition); err != nil {
			return err
		}
		if column.fill != "" {
			if _, err = tx.Exec(column.fill); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func verifyTeamVersion(tx *sql.Tx, t *model.Team) error {
	var valid bool
	err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM settings s,json_each(s.value,'$.teams') t WHERE s.key='app' AND json_extract(s.value,'$.orchestrationEnabled')=1 AND json_extract(t.value,'$.id')=? AND json_extract(t.value,'$.version')=?)`, t.ID, t.Version).Scan(&valid)
	if err != nil {
		return err
	}
	if !valid {
		return errors.New("Team changed. Reload the teams before saving.")
	}
	return nil
}

func insertTeamBinding(tx *sql.Tx, t model.Thread) error {
	r, err := tx.Exec(`INSERT INTO chat_teams(thread_id,binding)
 SELECT id,? FROM threads WHERE id=? AND status='idle' AND remote_id='' AND archived=0
 AND NOT EXISTS(SELECT 1 FROM turns WHERE thread_id=threads.id)
 AND NOT EXISTS(SELECT 1 FROM queue WHERE thread_id=threads.id)
 AND NOT EXISTS(SELECT 1 FROM items WHERE thread_id=threads.id)
 AND NOT EXISTS(SELECT 1 FROM chat_teams WHERE thread_id=threads.id)`, mustJSON(teamBinding{t.Team, t.TeamRole, t.TeamParentID}), t.ID)
	if err != nil {
		return err
	}
	if count, err := r.RowsAffected(); err != nil || count != 1 {
		return errors.New("Select a team in an empty chat")
	}
	return nil
}

func (s *Store) SetConfirmedModel(thread, name string) error {
	_, err := s.db.Exec("UPDATE chat_teams SET confirmed_model=? WHERE thread_id=?", name, thread)
	return err
}
func (s *Store) ConfirmedModel(thread string) string {
	var name string
	_ = s.db.QueryRow("SELECT confirmed_model FROM chat_teams WHERE thread_id=?", thread).Scan(&name)
	return name
}

func (s *Store) TeamInfo(id string) (*model.Team, string, string, error) {
	var raw, ws string
	err := s.db.QueryRow("SELECT COALESCE(c.binding,''),t.workspace_id FROM threads t LEFT JOIN chat_teams c ON c.thread_id=t.id WHERE t.id=?", id).Scan(&raw, &ws)
	if err != nil || raw == "" {
		return nil, "", ws, err
	}
	var b teamBinding
	if err = json.Unmarshal([]byte(raw), &b); err != nil {
		return nil, "", "", err
	}
	return b.Team, b.Role, ws, nil
}

func (s *Store) CheckTeamRemoval(id string) error {
	var active bool
	err := s.db.QueryRow(`SELECT EXISTS(
 SELECT 1 FROM orch_team_runs tr LEFT JOIN orch_dispatches d ON d.runId=tr.runId
 WHERE (tr.threadId=? OR d.threadId=?) AND
 (d.status IN ('starting','running','stopping') OR (tr.stopped=0 AND EXISTS (SELECT 1 FROM orch_team_queue q WHERE q.runId=tr.runId AND q.requested=1)))
 )`, id, id).Scan(&active)
	if err != nil {
		return err
	}
	if active {
		return errors.New("Stop the team before archiving or deleting this chat")
	}
	return nil
}

func (s *Store) TeamControlsWorkspace(current, selected string) (bool, error) {
	var busy bool
	err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM threads t JOIN chat_teams c ON c.thread_id=t.id
 WHERE t.workspace_id IN (?,?) AND t.status IN ('starting','running','waiting_approval'))`, current, selected).Scan(&busy)
	return busy, err
}
