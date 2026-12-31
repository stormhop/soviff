package store

import (
	"database/sql"
	"errors"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const taskMembers = " WHERE json_extract(w.data,'$.taskId')=? ORDER BY json_extract(w.data,'$.createdAt'),w.id"

const taskScope = `COALESCE(json_extract(data,'$.taskId'),project_id)=(SELECT COALESCE(json_extract(data,'$.taskId'),project_id) FROM workspaces WHERE id=?) OR project_id=(SELECT json_extract(data,'$.taskId') FROM workspaces WHERE id=?)`

func (s *Store) TaskScope(workspaceID string) (map[string]bool, error) {
	rows, err := s.db.Query("SELECT id FROM workspaces WHERE "+taskScope, workspaceID, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids[id] = true
	}
	return ids, rows.Err()
}

func (s *Store) TaskWorkspaces(taskID string) ([]model.Workspace, error) {
	if taskID == "" {
		return []model.Workspace{}, nil
	}
	return readRecords[model.Workspace](s.db, workspaceSelect+taskMembers, taskID)
}

func (s *Store) ProjectPathKnown(path string) (bool, error) {
	var known bool
	err := s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM projects WHERE path=? UNION ALL SELECT 1 FROM workspaces WHERE path=?)", path, path).Scan(&known)
	return known, err
}

func (s *Store) releaseTaskTx(tx *sql.Tx, taskID string) ([]model.Event, error) {
	members, err := readRecords[model.Workspace](tx, workspaceSelect+taskMembers, taskID)
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec("UPDATE workspaces SET data=json_remove(data,'$.taskId','$.taskReady') WHERE json_extract(data,'$.taskId')=?", taskID); err != nil {
		return nil, err
	}
	var events []model.Event
	for _, w := range members {
		w.TaskID, w.TaskReady = "", false
		ev, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, w)
		if err != nil {
			return nil, err
		}
		events = append(events, ev)
	}
	return events, nil
}

func (s *Store) HideTask(id string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		events, err := s.releaseTaskTx(tx, id)
		if err != nil {
			return nil, err
		}
		folders, err := readRecords[model.Workspace](tx, workspaceSelect+" WHERE w.project_id=?", id)
		if err != nil {
			return nil, err
		}
		if len(folders) == 0 {
			return nil, ErrNotFound
		}
		for _, w := range folders {
			ev, err := s.catalogEvent(tx, model.EventWorkspaceRemoved, w)
			if err != nil {
				return nil, err
			}
			events = append(events, ev)
		}
		if _, err := tx.Exec("UPDATE projects SET data=json_set(data,'$.hiddenAt',?) WHERE id=?", formatTime(time.Now().UTC()), id); err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventProjectRemoved, map[string]string{"id": id})
		return append(events, ev), err
	})
	return err
}

func (s *Store) RestoreTask(id string, members []string) (model.Project, error) {
	var p model.Project
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var err error
		p, err = readRecord[model.Project](tx.QueryRow("SELECT data FROM projects WHERE id=? AND json_type(data,'$.task') IS NOT NULL", id))
		if err != nil || p.Task == nil {
			return nil, errors.New("The task is no longer available")
		}
		p.HiddenAt = nil
		if _, err := tx.Exec("UPDATE projects SET data=? WHERE id=?", mustJSON(p), id); err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventProjectUpdated, p)
		if err != nil {
			return nil, err
		}
		events := []model.Event{ev}
		folders, err := readRecords[model.Workspace](tx, workspaceSelect+" WHERE w.project_id=?", id)
		if err != nil {
			return nil, err
		}
		for _, w := range folders {
			ev, err := s.catalogEvent(tx, model.EventWorkspaceCreated, w)
			if err != nil {
				return nil, err
			}
			events = append(events, ev)
		}
		for _, member := range members {
			w, err := readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", member))
			if errors.Is(err, sql.ErrNoRows) || err == nil && w.TaskID != "" {
				continue
			}
			if err != nil {
				return nil, err
			}
			w.TaskID, w.TaskReady = id, true
			if _, err := tx.Exec("UPDATE workspaces SET data=json_remove(?,'$.status') WHERE id=?", mustJSON(w), w.ID); err != nil {
				return nil, err
			}
			ev, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, w)
			if err != nil {
				return nil, err
			}
			events = append(events, ev)
		}
		return events, nil
	})
	return p, err
}

func (s *Store) PurgeHiddenTasks() ([]model.Project, error) {
	removed, err := readRecords[model.Project](s.db, "SELECT data FROM projects WHERE hidden_at IS NOT NULL AND json_type(data,'$.task') IS NOT NULL")
	if err != nil || len(removed) == 0 {
		return nil, err
	}
	_, err = s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		for _, p := range removed {
			if _, err := tx.Exec("DELETE FROM threads WHERE workspace_id IN (SELECT id FROM workspaces WHERE project_id=?)", p.ID); err != nil {
				return nil, err
			}
			if _, err := tx.Exec("DELETE FROM workspaces WHERE project_id=?", p.ID); err != nil {
				return nil, err
			}
			if _, err := tx.Exec("DELETE FROM projects WHERE id=?", p.ID); err != nil {
				return nil, err
			}
		}
		return nil, nil
	})
	return removed, err
}

func (s *Store) MoveWorkspaceChats(from, to model.Workspace) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		rows, err := tx.Query("SELECT id FROM threads WHERE workspace_id=?", from.ID)
		if err != nil {
			return nil, err
		}
		var chats []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return nil, err
			}
			chats = append(chats, id)
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
		var events []model.Event
		for _, id := range chats {
			if _, err := tx.Exec("UPDATE threads SET workspace_id=?,worktree='',branch='',base_commit='',remote_id='',meta_json=json_set(meta_json,'$.copiedHistory',json('true')) WHERE id=?", to.ID, id); err != nil {
				return nil, err
			}
			ev, err := s.threadUpdateTx(tx, id, "")
			if err != nil {
				return nil, err
			}
			events = append(events, ev)
		}
		return events, nil
	})
	return err
}
