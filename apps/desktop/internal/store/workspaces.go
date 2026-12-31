package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

type catalogReader interface {
	Query(string, ...any) (*sql.Rows, error)
	QueryRow(string, ...any) *sql.Row
}

func readRecord[T any](row *sql.Row) (v T, err error) {
	var data []byte
	if err = row.Scan(&data); err == nil {
		err = json.Unmarshal(data, &v)
	}
	return
}
func readRecords[T any](db catalogReader, query string, args ...any) ([]T, error) {
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []T{}
	for rows.Next() {
		var data []byte
		var v T
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, rows.Err()
}

var everyWorkspaceSelect = `SELECT json_set(w.data,'$.status',CASE (SELECT max(CASE status WHEN 'waiting_approval' THEN 5 WHEN 'paused' THEN 5 WHEN 'running' THEN 4 WHEN 'starting' THEN 4 ELSE CASE WHEN ` + orchestration.NeedsDecision("threads.id") + ` THEN 5 ELSE CASE status WHEN 'failed' THEN CASE WHEN COALESCE((SELECT seq FROM thread_attention WHERE thread_id=threads.id),0)>COALESCE((SELECT seq FROM thread_reads WHERE thread_id=threads.id),0) THEN 3 ELSE 2 END WHEN 'completed' THEN 2 ELSE 1 END END END) FROM threads WHERE workspace_id=w.id AND archived=0) WHEN 5 THEN 'needs' WHEN 4 THEN 'working' WHEN 3 THEN 'failed' WHEN 2 THEN 'done' ELSE 'idle' END) FROM workspaces w JOIN projects owner ON owner.id=w.project_id AND owner.hidden_at IS NULL`
var workspaceSelect = everyWorkspaceSelect + ` AND json_extract(w.data,'$.hiddenAt') IS NULL`

func (s *Store) Projects() ([]model.Project, error) {
	return readRecords[model.Project](s.db, "SELECT data FROM projects WHERE hidden_at IS NULL ORDER BY sort_order,added_at,id")
}
func (s *Store) Project(id string) (model.Project, error) {
	return readRecord[model.Project](s.db.QueryRow("SELECT data FROM projects WHERE id=? AND hidden_at IS NULL", id))
}
func (s *Store) ProjectAtPath(path string) (model.Project, error) {
	return readRecord[model.Project](s.db.QueryRow("SELECT data FROM projects WHERE path=? AND hidden_at IS NULL", path))
}

func (s *Store) CatalogPaths() (int64, []string, error) {
	var version int64
	if err := s.db.QueryRow("PRAGMA data_version").Scan(&version); err != nil {
		return 0, nil, err
	}
	rows, err := s.db.Query(`SELECT path FROM projects WHERE hidden_at IS NULL
		UNION SELECT w.path FROM workspaces w JOIN projects p ON p.id=w.project_id
		WHERE p.hidden_at IS NULL AND json_extract(w.data,'$.hiddenAt') IS NULL AND NOT w.is_main AND NOT w.is_archived AND w.setup_state IS NOT 'creating'
		ORDER BY path`)
	if err != nil {
		return 0, nil, err
	}
	defer rows.Close()
	var paths []string
	for rows.Next() {
		var path string
		if err := rows.Scan(&path); err != nil {
			return 0, nil, err
		}
		paths = append(paths, path)
	}
	return version, paths, rows.Err()
}

func (s *Store) Workspaces(project string) ([]model.Workspace, error) {
	query := workspaceSelect
	if project != "" {
		return readRecords[model.Workspace](s.db, query+" WHERE w.project_id=? ORDER BY w.sort_order,w.id", project)
	}
	return readRecords[model.Workspace](s.db, query+" ORDER BY w.project_id,w.sort_order,w.id")
}
func (s *Store) Workspace(id string) (model.Workspace, error) {
	return readRecord[model.Workspace](s.db.QueryRow(workspaceSelect+" WHERE w.id=?", id))
}

func (s *Store) catalogEvent(tx *sql.Tx, kind model.EventType, value any) (model.Event, error) {
	return s.appendEventTx(tx, model.Event{Type: kind, Data: json.RawMessage(mustJSON(value))})
}
func (s *Store) AddProject(p model.Project) error {
	_, err := s.addProjects([]model.Project{p}, false)
	return err
}

func (s *Store) ImportProjects(projects []model.Project) ([]model.Project, error) {
	return s.addProjects(projects, true)
}

func (s *Store) addProjects(projects []model.Project, importing bool) ([]model.Project, error) {
	saved := make([]model.Project, 0, len(projects))
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var events []model.Event
		for _, p := range projects {
			added, err := s.addProjectTx(tx, &p, importing)
			if err != nil {
				return nil, err
			}
			events = append(events, added...)
			saved = append(saved, p)
		}
		return events, nil
	})
	if err != nil {
		return nil, err
	}
	return saved, nil
}

func avoidRelocatedProjectID(tx *sql.Tx, p *model.Project) error {
	var taken bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM projects WHERE id=? AND path<>?)", p.ID, p.Path).Scan(&taken); err != nil {
		return err
	}
	if taken {
		p.ID = rand.Text()
	}
	return nil
}

func (s *Store) addProjectTx(tx *sql.Tx, p *model.Project, importing bool) ([]model.Event, error) {
	prior, err := readRecord[model.Project](tx.QueryRow("SELECT data FROM projects WHERE path=?", p.Path))
	if err == nil {
		if prior.HiddenAt == nil {
			return nil, errors.New("Project already added")
		}
		prior.HiddenAt = nil
		if prior.AgentTrust == "" {
			prior.AgentTrust = p.AgentTrust
		}
		if p.SpaceID != "" {
			prior.SpaceID = p.SpaceID
		}
		if importing {
			prior.ProjectGroupID = p.ProjectGroupID
			prior.ProjectGroupName = p.ProjectGroupName
		}
		if _, err = tx.Exec("UPDATE projects SET data=? WHERE id=?", mustJSON(prior), prior.ID); err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventProjectUpdated, prior)
		if err != nil {
			return nil, err
		}
		events := []model.Event{ev}
		ws, err := readRecords[model.Workspace](tx, workspaceSelect+" WHERE w.project_id=?", prior.ID)
		if err != nil {
			return nil, err
		}
		for _, w := range ws {
			ev, err := s.catalogEvent(tx, model.EventWorkspaceCreated, w)
			if err != nil {
				return nil, err
			}
			events = append(events, ev)
		}
		*p = prior
		return events, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if err := avoidRelocatedProjectID(tx, p); err != nil {
		return nil, err
	}
	if _, err := tx.Exec("INSERT INTO projects(id,data) VALUES(?,?)", p.ID, mustJSON(p)); err != nil {
		return nil, err
	}
	w := workspaces.Checkout(*p, model.Thread{})
	if _, err := tx.Exec("INSERT INTO workspaces(id,data) VALUES(?,json_remove(?,'$.status'))", w.ID, mustJSON(w)); err != nil {
		return nil, err
	}
	pe, err := s.catalogEvent(tx, model.EventProjectUpdated, p)
	if err != nil {
		return nil, err
	}
	w.Status = "idle"
	we, err := s.catalogEvent(tx, model.EventWorkspaceCreated, w)
	return []model.Event{pe, we}, err
}
func (s *Store) RemoveProject(id string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		ws, err := readRecords[model.Workspace](tx, workspaceSelect+" WHERE project_id=?", id)
		if err != nil {
			return nil, err
		}
		if len(ws) == 0 {
			return nil, ErrNotFound
		}
		events := []model.Event{}
		for _, w := range ws {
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
func (s *Store) ReorderProjects(ids []string) error {
	order := make(map[string]int, len(ids))
	for i, id := range ids {
		order[id] = i
	}
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		projects, err := readRecords[model.Project](tx, "SELECT data FROM projects WHERE hidden_at IS NULL AND json_type(data,'$.task') IS NULL")
		if err != nil {
			return nil, err
		}
		stale := errors.New("The project list changed. Try moving the project again.")
		if len(projects) != len(ids) || len(order) != len(ids) {
			return nil, stale
		}
		var events []model.Event
		for _, p := range projects {
			index, ok := order[p.ID]
			if !ok {
				return nil, stale
			}
			if index == p.SortOrder {
				continue
			}
			p.SortOrder = index
			if _, err := tx.Exec("UPDATE projects SET data=json_set(data,'$.sortOrder',?) WHERE id=?", index, p.ID); err != nil {
				return nil, err
			}
			event, err := s.catalogEvent(tx, model.EventProjectUpdated, p)
			if err != nil {
				return nil, err
			}
			events = append(events, event)
		}
		return events, nil
	})
	return err
}

func (s *Store) UpdateProject(id string, change func(*model.Project) error) (p model.Project, err error) {
	_, err = s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		previous, err := readRecord[model.Project](tx.QueryRow("SELECT data FROM projects WHERE id=? AND hidden_at IS NULL", id))
		if err != nil {
			return nil, err
		}
		var events []model.Event
		p, events, err = s.updateProjectTx(tx, id, change)
		if err != nil || p.SpaceID == previous.SpaceID {
			return events, err
		}
		cleared, err := s.clearReviewsTx(tx, id, []string{"GitHub", "GitLab"})
		return append(events, cleared...), err
	})
	return
}

func (s *Store) updateProjectTx(tx *sql.Tx, id string, change func(*model.Project) error) (model.Project, []model.Event, error) {
	p, err := readRecord[model.Project](tx.QueryRow("SELECT data FROM projects WHERE id=? AND hidden_at IS NULL", id))
	if err != nil {
		return p, nil, err
	}
	if err = change(&p); err != nil {
		return p, nil, err
	}
	if _, err = tx.Exec("UPDATE projects SET data=? WHERE id=?", mustJSON(p), id); err != nil {
		return p, nil, err
	}
	event, err := s.catalogEvent(tx, model.EventProjectUpdated, p)
	return p, []model.Event{event}, err
}

func (s *Store) UpdateWorkspace(id string, change func(*model.Workspace) error) (model.Workspace, error) {
	return s.updateWorkspace(id, func(_ *sql.Tx, w *model.Workspace) error { return change(w) })
}

func (s *Store) SetWorkspaceParent(id, parentID string) (model.Workspace, error) {
	return s.updateWorkspace(id, func(tx *sql.Tx, w *model.Workspace) error {
		if parentID == "" {
			w.ParentID = ""
			return nil
		}
		if w.IsMain || w.IsArchived {
			return errors.New("This workspace cannot have a parent")
		}
		seen := map[string]bool{id: true}
		for ancestor := parentID; ancestor != ""; {
			if seen[ancestor] {
				return errors.New("A workspace cannot be its own ancestor")
			}
			seen[ancestor] = true
			parent, err := readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", ancestor))
			if err != nil || parent.ProjectID != w.ProjectID || parent.IsArchived {
				return errors.New("Invalid parent workspace")
			}
			ancestor = parent.ParentID
		}
		w.ParentID = parentID
		return nil
	})
}

func (s *Store) updateWorkspace(id string, change func(*sql.Tx, *model.Workspace) error) (w model.Workspace, err error) {
	_, err = s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		w, err = readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", id))
		if err != nil {
			return nil, err
		}
		priorSetup := w.SetupState
		if err = change(tx, &w); err != nil {
			return nil, err
		}
		if _, err = tx.Exec("UPDATE workspaces SET data=json_remove(?,'$.status') WHERE id=?", mustJSON(w), id); err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, w)
		if err == nil && priorSetup != "failed" && w.SetupState == "failed" {
			failure, e := s.catalogEvent(tx, "workspace.setup.failed", w)
			return []model.Event{ev, failure}, e
		}
		return []model.Event{ev}, err
	})
	return
}

func (s *Store) workspaceThreadEvents(tx *sql.Tx, events []model.Event) ([]model.Event, error) {
	seen := map[string]bool{}
	for _, event := range events {
		switch event.Type {
		case model.EventThreadUpdated, model.EventThreadStatus, model.EventTurnStarted, model.EventTurnCompleted:
		default:
			continue
		}
		if seen[event.ThreadID] {
			continue
		}
		seen[event.ThreadID] = true
		w, err := readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=(SELECT workspace_id FROM threads WHERE id=?)", event.ThreadID))
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		w.LastActivityAt = event.Time
		if _, err = tx.Exec("UPDATE workspaces SET data=json_set(data,'$.lastActivityAt',?) WHERE id=?", formatTime(event.Time), w.ID); err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, w)
		if err != nil {
			return nil, err
		}
		events = append(events, ev)
	}
	return events, nil
}

func (s *Store) withWorkspaceStatus(tx *sql.Tx, threadID string, change func() ([]model.Event, error)) ([]model.Event, error) {
	query := workspaceSelect + " WHERE w.id=(SELECT workspace_id FROM threads WHERE id=?)"
	before, err := readRecord[model.Workspace](tx.QueryRow(query, threadID))
	missing := errors.Is(err, sql.ErrNoRows)
	if err != nil && !missing {
		return nil, err
	}
	events, err := change()
	if err != nil || missing {
		return events, err
	}
	after, err := readRecord[model.Workspace](tx.QueryRow(query, threadID))
	if err != nil || after.Status == before.Status {
		return events, err
	}
	event, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, after)
	return append(events, event), err
}

func (s *Store) MigrateWorkspaces(recent []string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var done bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM settings WHERE key='workspaceMigration')").Scan(&done); err != nil || done {
			return nil, err
		}
		now := time.Now().UTC()
		for _, path := range recent {
			if path != "" {
				if _, err := ensureCheckout(tx, model.Thread{Repo: path}, now, nil); err != nil {
					return nil, err
				}
			}
		}
		rows, err := tx.Query("SELECT id,repo,worktree,branch,base_commit,title,archived,created_at,updated_at FROM threads WHERE workspace_id='' AND repo!='' ORDER BY created_at,id")
		if err != nil {
			return nil, err
		}
		var old []model.Thread
		for rows.Next() {
			var t model.Thread
			var created, updated string
			if err := rows.Scan(&t.ID, &t.Repo, &t.Worktree, &t.Branch, &t.BaseCommit, &t.Title, &t.Archived, &created, &updated); err != nil {
				rows.Close()
				return nil, err
			}
			t.CreatedAt = parseTime(created)
			t.UpdatedAt = parseTime(updated)
			old = append(old, t)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
		for _, t := range old {
			id, err := ensureCheckout(tx, t, now, nil)
			if err != nil {
				return nil, err
			}
			if _, err = tx.Exec("UPDATE threads SET workspace_id=? WHERE id=?", id, t.ID); err != nil {
				return nil, err
			}
		}
		_, err = tx.Exec("INSERT INTO settings(key,value,updated_at) VALUES('workspaceMigration','1',CURRENT_TIMESTAMP)")
		return nil, err
	})
	return err
}

type catalogInsert func(model.EventType, any) error

func ensureCheckout(tx *sql.Tx, t model.Thread, now time.Time, inserted catalogInsert) (string, error) {
	p, err := readRecord[model.Project](tx.QueryRow("SELECT data FROM projects WHERE path=?", t.Repo))
	if errors.Is(err, sql.ErrNoRows) {
		p = workspaces.Project(t.Repo, "git", now)
		if err := avoidRelocatedProjectID(tx, &p); err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	save := func(statement, id string, data any, event model.EventType) error {
		result, err := tx.Exec(statement, id, mustJSON(data))
		if err != nil {
			return err
		}
		n, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if n != 0 && inserted != nil {
			if w, ok := data.(model.Workspace); ok {
				w.Status = "idle"
				data = w
			}
			return inserted(event, data)
		}
		return nil
	}
	if err := save("INSERT INTO projects(id,data) VALUES(?,?) ON CONFLICT(id) DO NOTHING", p.ID, p, model.EventProjectUpdated); err != nil {
		return "", err
	}
	const insertWorkspace = "INSERT INTO workspaces(id,data) VALUES(?,json_remove(?,'$.status')) ON CONFLICT(id) DO NOTHING"
	ensure := func(w model.Workspace) (string, error) {
		var id string
		err := tx.QueryRow("SELECT id FROM workspaces WHERE project_id=? AND path=?", p.ID, w.Path).Scan(&id)
		if err == nil {
			return id, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", err
		}
		return w.ID, save(insertWorkspace, w.ID, w, model.EventWorkspaceCreated)
	}
	primary, err := ensure(workspaces.Checkout(p, model.Thread{}))
	if err != nil || t.Worktree == "" || t.Worktree == t.Repo {
		return primary, err
	}
	return ensure(workspaces.Checkout(p, t))
}

func (s *Store) WorkspaceChatCount(id string) (int, error) {
	var count int
	err := s.db.QueryRow("SELECT count(*) FROM threads WHERE workspace_id=?", id).Scan(&count)
	return count, err
}

func (s *Store) WorkspaceAtPath(path string) (model.Workspace, error) {
	return readRecord[model.Workspace](s.db.QueryRow(workspaceSelect+" WHERE w.path=? AND w.is_archived=0", path))
}

func (s *Store) HiddenWorkspaces(project string) ([]model.Workspace, error) {
	return readRecords[model.Workspace](s.db, everyWorkspaceSelect+" WHERE w.project_id=? AND json_extract(w.data,'$.hiddenAt') IS NOT NULL", project)
}

func (s *Store) HideWorkspaces(ids []string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var events []model.Event
		for _, id := range ids {
			w, err := readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", id))
			if err != nil {
				return nil, err
			}
			p, err := readRecord[model.Project](tx.QueryRow("SELECT data FROM projects WHERE id=?", w.ProjectID))
			if err != nil {
				return nil, err
			}
			p.FoundWorktrees = slices.DeleteFunc(p.FoundWorktrees, func(found model.FoundWorktree) bool { return found.Path == w.Path })
			p.FoundWorktrees = append(p.FoundWorktrees, model.FoundWorktree{Path: w.Path, Branch: w.Branch, Hidden: true})
			slices.SortFunc(p.FoundWorktrees, func(a, b model.FoundWorktree) int { return strings.Compare(a.Path, b.Path) })
			if _, err := tx.Exec("UPDATE projects SET data=? WHERE id=?", mustJSON(p), p.ID); err != nil {
				return nil, err
			}
			if _, err := tx.Exec("UPDATE workspaces SET data=json_set(data,'$.hiddenAt',?) WHERE id=?", formatTime(time.Now().UTC()), id); err != nil {
				return nil, err
			}
			removed, err := s.catalogEvent(tx, model.EventWorkspaceRemoved, w)
			if err != nil {
				return nil, err
			}
			updated, err := s.catalogEvent(tx, model.EventProjectUpdated, p)
			if err != nil {
				return nil, err
			}
			events = append(events, removed, updated)
		}
		return events, nil
	})
	return err
}

func (s *Store) ShowWorkspace(id string) (w model.Workspace, err error) {
	_, err = s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec("UPDATE workspaces SET data=json_remove(data,'$.hiddenAt') WHERE id=?", id); err != nil {
			return nil, err
		}
		w, err = readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", id))
		if err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventWorkspaceCreated, w)
		return []model.Event{ev}, err
	})
	return
}

func (s *Store) InsertWorkspace(w model.Workspace) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec("INSERT INTO workspaces(id,data) VALUES(?,json_remove(?,'$.status'))", w.ID, mustJSON(w)); err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventWorkspaceCreated, w)
		return []model.Event{ev}, err
	})
	return err
}
func (s *Store) CancelWorkspace(w model.Workspace) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec("DELETE FROM workspaces WHERE id=?", w.ID); err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventWorkspaceRemoved, w)
		return []model.Event{ev}, err
	})
	return err
}

func (s *Store) MigrateWorkspaceSetup() error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		result, err := tx.Exec("INSERT OR IGNORE INTO settings(key,value,updated_at) VALUES('workspaceSetupMigration','1',CURRENT_TIMESTAMP)")
		if err != nil {
			return nil, err
		}
		n, err := result.RowsAffected()
		if err != nil || n == 0 {
			return nil, err
		}
		_, err = tx.Exec("UPDATE projects SET data=json_set(data,'$.branchPrefix','soviff/') WHERE json_type(data,'$.branchPrefix') IS NULL")
		return nil, err
	})
	return err
}

func (s *Store) RemoveWorkspace(w model.Workspace, deleteChats bool) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		events := []model.Event{}
		children, err := readRecords[model.Workspace](tx, workspaceSelect+" WHERE parent_id=? AND project_id=?", w.ID, w.ProjectID)
		if err != nil {
			return nil, err
		}
		for _, child := range children {
			child.ParentID = ""
			if _, err = tx.Exec("UPDATE workspaces SET data=json_remove(data,'$.parentId') WHERE id=?", child.ID); err != nil {
				return nil, err
			}
			ev, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, child)
			if err != nil {
				return nil, err
			}
			events = append(events, ev)
		}
		rows, err := tx.Query("SELECT id FROM threads WHERE workspace_id=?", w.ID)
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
		for _, id := range chats {
			kind := model.EventThreadUpdated
			var data json.RawMessage
			if deleteChats {
				kind = model.EventThreadDeleted
				_, err = tx.Exec("DELETE FROM threads WHERE id=?", id)
				data = json.RawMessage(`{}`)
			} else {
				if _, err := tx.Exec("INSERT OR REPLACE INTO archived_thread_locations(thread_id,path) VALUES(?,?)", id, w.Path); err != nil {
					return nil, err
				}
				_, err = tx.Exec("UPDATE threads SET archived=1, workspace_id='' WHERE id=?", id)
			}
			if err != nil {
				return nil, err
			}
			if !deleteChats {
				thread, e := loadThreadTx(tx, id)
				if e != nil {
					return nil, e
				}
				data, err = json.Marshal(thread)
				if err != nil {
					return nil, err
				}
			}
			ev, err := s.appendEventTx(tx, model.Event{ThreadID: id, Type: kind, Data: data})
			if err != nil {
				return nil, err
			}
			events = append(events, ev)
		}
		if _, err = tx.Exec("DELETE FROM workspaces WHERE id=?", w.ID); err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, model.EventWorkspaceRemoved, w)
		return append(events, ev), err
	})
	return err
}
