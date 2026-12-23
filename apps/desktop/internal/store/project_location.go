package store

import (
	"database/sql"
	"errors"
	"path/filepath"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func relocatedPath(path, previous, next string) string {
	rel, err := filepath.Rel(previous, path)
	if err != nil || !filepath.IsLocal(rel) {
		return path
	}
	return filepath.Join(next, rel)
}

func (s *Store) RelocateProject(id, previous, next string) (model.Project, error) {
	var project model.Project
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var err error
		project, err = readRecord[model.Project](tx.QueryRow("SELECT data FROM projects WHERE id=? AND hidden_at IS NULL", id))
		if err != nil {
			return nil, err
		}
		if project.Path != previous {
			return nil, errors.New("The project folder changed. Try again.")
		}
		var taken bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM projects WHERE path=? AND id<>?
			UNION ALL SELECT 1 FROM workspaces WHERE path=? AND (project_id<>? OR NOT is_main))`,
			next, id, next, id).Scan(&taken); err != nil {
			return nil, err
		}
		if taken {
			return nil, errors.New("This folder already belongs to a project or workspace")
		}
		workspaces, err := readRecords[model.Workspace](tx, everyWorkspaceSelect+" WHERE w.project_id=?", id)
		if err != nil {
			return nil, err
		}
		project.Path = next
		project.PathUnavailable = false
		if project.DisplayName == filepath.Base(previous) {
			project.DisplayName = filepath.Base(next)
		}
		if _, err := tx.Exec("UPDATE projects SET data=? WHERE id=?", mustJSON(project), id); err != nil {
			return nil, err
		}
		updated, err := s.catalogEvent(tx, model.EventProjectUpdated, project)
		if err != nil {
			return nil, err
		}
		events := []model.Event{updated}
		for _, w := range workspaces {
			if w.SetupState == "creating" || w.SetupState == "setup" {
				return nil, errors.New("Wait for workspace setup to finish before changing the project folder")
			}
			old := w.Path
			w.Path = relocatedPath(old, previous, next)
			if w.IsMain {
				w.Path = next
				w.Prunable = false
				w.PathUnavailable = false
				if !w.DisplayNameIsPinned && w.DisplayName == filepath.Base(previous) {
					w.DisplayName = project.DisplayName
				}
			}
			if _, err := tx.Exec("UPDATE workspaces SET data=json_remove(?,'$.status') WHERE id=?", mustJSON(w), w.ID); err != nil {
				return nil, err
			}
			if old != w.Path {
				if _, err := tx.Exec("UPDATE threads SET worktree=? WHERE repo=? AND worktree=?", w.Path, previous, old); err != nil {
					return nil, err
				}
				if _, err := tx.Exec(`UPDATE archived_thread_locations SET path=? WHERE path=?
					AND thread_id IN (SELECT id FROM threads WHERE repo=?)`, w.Path, old, previous); err != nil {
					return nil, err
				}
			}
			if w.HiddenAt != nil {
				continue
			}
			ev, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, w)
			if err != nil {
				return nil, err
			}
			events = append(events, ev)
		}
		_, err = tx.Exec("UPDATE threads SET repo=? WHERE repo=?", next, previous)
		return events, err
	})
	return project, err
}
