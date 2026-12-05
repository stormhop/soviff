package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/automations"
	"strconv"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

const activitySchema = `CREATE TABLE IF NOT EXISTS activity(
id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
thread_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
created_at TEXT NOT NULL, read_at TEXT NOT NULL DEFAULT '', resolved_at TEXT NOT NULL DEFAULT '', tab_id TEXT NOT NULL DEFAULT '', cleared INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS activity_thread ON activity(thread_id);
CREATE INDEX IF NOT EXISTS activity_workspace_read ON activity(workspace_id,read_at);`

func seedPendingActivity(db *sql.DB) error {
	_, err := db.Exec(`INSERT INTO activity(id,workspace_id,thread_id,kind,title,body,created_at,tab_id)
 SELECT 'approval:'||a.id,w.id,t.id,CASE WHEN a.kind='question' THEN 'question' ELSE 'approval' END,t.title,a.summary,a.created_at,'chat:'||t.id
 FROM approvals a JOIN threads t ON t.id=a.thread_id JOIN workspaces w ON w.id=t.workspace_id WHERE a.status='pending' AND a.auto_decision='' ON CONFLICT(id) DO NOTHING`)
	return err
}

type Activity struct {
	Provider    string `json:"provider,omitempty"`
	ID          string `json:"id"`
	WorkspaceID string `json:"workspaceId"`
	ThreadID    string `json:"threadId"`
	Kind        string `json:"kind"`
	Title       string `json:"title"`
	Body        string `json:"body"`
	CreatedAt   string `json:"createdAt"`
	ReadAt      string `json:"readAt"`
	ResolvedAt  string `json:"resolvedAt"`
	TabID       string `json:"tabId"`
}

func (s *Store) Activities() ([]Activity, error) {
	rows, err := s.db.Query("SELECT id,workspace_id,thread_id,kind,title,body,created_at,read_at,resolved_at,tab_id,coalesce((SELECT provider FROM threads WHERE id=activity.thread_id),'') FROM activity WHERE cleared=0 AND workspace_id IN (SELECT w.id FROM workspaces w JOIN projects p ON p.id=w.project_id WHERE p.hidden_at IS NULL) ORDER BY created_at DESC,id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Activity{}
	for rows.Next() {
		var a Activity
		if err := rows.Scan(&a.ID, &a.WorkspaceID, &a.ThreadID, &a.Kind, &a.Title, &a.Body, &a.CreatedAt, &a.ReadAt, &a.ResolvedAt, &a.TabID, &a.Provider); err != nil {
			return nil, err
		}
		list = append(list, a)
	}
	return list, rows.Err()
}

func (s *Store) UnreadActivity() (int, error) {
	var count int
	err := s.db.QueryRow("SELECT count(*) FROM activity WHERE cleared=0 AND read_at='' AND workspace_id IN (SELECT w.id FROM workspaces w JOIN projects p ON p.id=w.project_id WHERE p.hidden_at IS NULL)").Scan(&count)
	return count, err
}

func (s *Store) ChangeActivity(action string, ids []string, workspace string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		now := formatTime(time.Now())
		query := "UPDATE activity SET read_at=?"
		args := []any{now}
		switch action {
		case "read-all":
			query += " WHERE read_at='' AND cleared=0"
		case "visit":
			query += " WHERE read_at='' AND workspace_id=? AND cleared=0"
			args = append(args, workspace)
		case "read", "unread", "clear":
			if action == "clear" {
				query += " , cleared=1"
			} else if action == "unread" {
				args[0] = ""
			}
			query += " WHERE cleared=0 AND id IN (SELECT value FROM json_each(?))"
			args = append(args, mustJSON(ids))
		default:
			return nil, errors.New("Unknown activity action")
		}
		rows, err := tx.Query(query+" RETURNING workspace_id", args...)
		if err != nil {
			return nil, err
		}
		touched := map[string]bool{}
		for rows.Next() {
			var id string
			if e := rows.Scan(&id); e != nil {
				rows.Close()
				return nil, e
			}
			touched[id] = true
		}
		if err := rows.Close(); err != nil {
			return nil, err
		}
		if rows.Err() != nil {
			return nil, rows.Err()
		}
		if len(touched) == 0 {
			return nil, nil
		}
		ev, err := s.catalogEvent(tx, "activity.updated", map[string]string{"action": action})
		if err != nil {
			return nil, err
		}
		return s.activityWorkspaceDots(tx, []model.Event{ev}, touched)
	})
	return err
}

func (s *Store) activityEvents(tx *sql.Tx, events []model.Event) ([]model.Event, error) {
	touched := map[string]bool{}
	for _, ev := range events {
		a := Activity{ThreadID: ev.ThreadID, CreatedAt: formatTime(ev.Time)}
		switch ev.Type {
		case model.EventThreadDeleted:
			var ws string
			err := tx.QueryRow("DELETE FROM activity WHERE thread_id=? RETURNING workspace_id", ev.ThreadID).Scan(&ws)
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			if err != nil {
				return nil, err
			}
			touched[ws] = true
			changed, err := s.catalogEvent(tx, "activity.updated", map[string]string{"threadId": ev.ThreadID})
			if err != nil {
				return nil, err
			}
			events = append(events, changed)
			continue
		case model.EventApprovalResolved:
			var approval model.Approval
			if err := json.Unmarshal(ev.Data, &approval); err != nil {
				return nil, err
			}
			r, err := tx.Exec("UPDATE activity SET resolved_at=?, read_at=? WHERE id=?", a.CreatedAt, a.CreatedAt, "approval:"+approval.ID)
			if err != nil {
				return nil, err
			}
			if n, _ := r.RowsAffected(); n == 0 {
				continue
			}
			update, err := s.catalogEvent(tx, "activity.updated", map[string]string{"id": "approval:" + approval.ID})
			if err != nil {
				return nil, err
			}
			events = append(events, update)
			var id string
			if err = tx.QueryRow("SELECT workspace_id FROM activity WHERE id=?", "approval:"+approval.ID).Scan(&id); err != nil {
				return nil, err
			}
			touched[id] = true
			continue
		case model.EventApprovalRequested:
			var approval model.Approval
			if err := json.Unmarshal(ev.Data, &approval); err != nil {
				return nil, err
			}
			if approval.AutoDecision != "" {
				continue
			}
			a.ID = "approval:" + approval.ID
			a.Kind = approval.Kind
			if a.Kind != "question" {
				a.Kind = "approval"
			}
			a.Body = approval.Summary
		case model.EventTurnCompleted:
			var turn model.Turn
			if err := json.Unmarshal(ev.Data, &turn); err != nil {
				return nil, err
			}
			a.ID = "turn:" + turn.ID
			a.Kind = turn.Status
			switch a.Kind {
			case "completed":
				a.Body = "Agent finished a turn"
			case "failed":
				a.Body = "Agent turn failed"
			default:
				continue
			}
		case "automation.run.updated":
			var run automations.AutomationRun
			if err := json.Unmarshal(ev.Data, &run); err != nil {
				return nil, err
			}
			if run.EndedAt.IsZero() {
				continue
			}
			a.ID = "automation:" + run.ID
			a.Kind = "automation." + run.Status
			a.Body = run.Status
			if run.Reason != "" {
				a.Body += " · " + run.Reason
			}
			if err := tx.QueryRow(`SELECT json_extract(definition,'$.name'),coalesce((SELECT id FROM workspaces WHERE id=?),(SELECT id FROM workspaces WHERE project_id=json_extract(definition,'$.projectId') ORDER BY is_main DESC LIMIT 1),'') FROM automation_runs WHERE id=?`, run.WorkspaceID, run.ID).Scan(&a.Title, &a.WorkspaceID); err != nil {
				return nil, err
			}
			a.ThreadID = run.ThreadID
			if run.ThreadID != "" {
				a.TabID = "chat:" + run.ThreadID
			}
		case "checks.failed", "automation.failed":
			var failure struct{ ID, WorkspaceID, Title, Body string }
			if err := json.Unmarshal(ev.Data, &failure); err != nil {
				return nil, err
			}
			a.ID = string(ev.Type) + ":" + failure.WorkspaceID + ":" + failure.ID
			a.WorkspaceID = failure.WorkspaceID
			a.Title = failure.Title
			a.Body = failure.Body
			a.Kind = string(ev.Type)
		case "pty.bell":
			var bell struct{ ID, WorkspaceID string }
			if err := json.Unmarshal(ev.Data, &bell); err != nil {
				return nil, err
			}
			if bell.WorkspaceID == "" {
				continue
			}
			a.ID = "bell:" + strconv.FormatUint(ev.Seq, 10)
			a.Kind = "bell"
			a.WorkspaceID = bell.WorkspaceID
			err := tx.QueryRow(`SELECT json_extract(tab.value,'$.id') FROM workspace_layouts l,json_each(l.layout_json,'$.tabs') tab WHERE l.workspace_id=? AND json_extract(tab.value,'$.entityId')=? LIMIT 1`, bell.WorkspaceID, bell.ID).Scan(&a.TabID)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return nil, err
			}
			a.Title = "Terminal bell"
		case "workspace.setup.failed":
			var w model.Workspace
			if err := json.Unmarshal(ev.Data, &w); err != nil {
				return nil, err
			}
			if w.SetupState != "failed" {
				continue
			}
			a.ID = "setup:" + w.ID + ":" + strconv.FormatUint(ev.Seq, 10)
			a.Kind = "setup.failed"
			a.WorkspaceID = w.ID
			a.Title = w.DisplayName
			a.Body = w.SetupError
		default:
			continue
		}
		if a.ThreadID != "" {
			err := tx.QueryRow("SELECT coalesce(workspace_id,''),title FROM threads WHERE id=?", a.ThreadID).Scan(&a.WorkspaceID, &a.Title)
			if err != nil {
				return nil, err
			}
			a.TabID = "chat:" + a.ThreadID
		}
		if a.WorkspaceID == "" {
			continue
		}
		r, err := tx.Exec("INSERT INTO activity(id,workspace_id,thread_id,kind,title,body,created_at,tab_id) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING", a.ID, a.WorkspaceID, a.ThreadID, a.Kind, a.Title, a.Body, a.CreatedAt, a.TabID)
		if err != nil {
			return nil, err
		}
		if n, _ := r.RowsAffected(); n == 0 {
			continue
		}
		update, err := s.catalogEvent(tx, "activity.created", a)
		if err != nil {
			return nil, err
		}
		events = append(events, update)
		touched[a.WorkspaceID] = true
	}
	return s.activityWorkspaceDots(tx, events, touched)
}

func (s *Store) activityWorkspaceDots(tx *sql.Tx, events []model.Event, touched map[string]bool) ([]model.Event, error) {
	for id := range touched {
		var unread bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM activity WHERE workspace_id=? AND cleared=0 AND read_at='')", id).Scan(&unread); err != nil {
			return nil, err
		}
		w, err := readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", id))
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if w.IsUnread == unread {
			continue
		}
		w.IsUnread = unread
		if _, err = tx.Exec("UPDATE workspaces SET data=json_set(data,'$.isUnread',json(?)) WHERE id=?", strconv.FormatBool(unread), id); err != nil {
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

type DashboardAgent struct {
	Children     json.RawMessage `json:"children"`
	ID           string          `json:"id"`
	WorkspaceID  string          `json:"workspaceId"`
	Title        string          `json:"title"`
	Provider     string          `json:"provider"`
	Model        string          `json:"model"`
	Status       string          `json:"status"`
	UpdatedAt    string          `json:"updatedAt"`
	Preview      string          `json:"preview"`
	ApprovalID   string          `json:"approvalId"`
	ApprovalKind string          `json:"approvalKind"`
}

func (s *Store) DashboardAgents() ([]DashboardAgent, error) {
	rows, err := s.db.Query(`SELECT t.id,t.workspace_id,t.title,t.provider,t.model,t.status,t.updated_at,coalesce(a.summary,(SELECT substr(json_extract(i.payload_json,'$.text'),1,500) FROM items i WHERE i.thread_id=t.id AND i.kind IN ('assistant_message','user_message') ORDER BY i.rowid DESC LIMIT 1),''),coalesce(a.id,''),coalesce(a.kind,''),
 (SELECT json_group_array(json_object('id',id,'name',name,'status',status)) FROM (
 SELECT coalesce(c.key,i.id) id,
 coalesce(c.key,json_extract(i.payload_json,'$.name'),json_extract(i.payload_json,'$.tool'),json_extract(i.payload_json,'$.Tool'),'Agent') name,
 coalesce(json_extract(c.value,'$.status'),json_extract(c.value,'$.Status'),json_extract(i.payload_json,'$.status'),i.status) status,max(i.seq_order)
 FROM items i LEFT JOIN json_each(coalesce(json_extract(i.payload_json,'$.agentsStates'),json_extract(i.payload_json,'$.AgentsStates'))) c ON c.type='object'
 WHERE i.kind='subagent' AND i.turn_id=(SELECT id FROM turns WHERE thread_id=t.id ORDER BY turn_index DESC LIMIT 1)
 GROUP BY coalesce(c.key,i.id) UNION ALL SELECT d.id,ct.title,d.status,0 FROM orch_dispatches d JOIN orch_runs r ON r.id=d.runId JOIN threads ct ON ct.id=d.threadId WHERE r.coordinator=t.id)) FROM threads t JOIN workspaces w ON w.id=t.workspace_id LEFT JOIN approvals a ON a.id=(SELECT id FROM approvals WHERE thread_id=t.id AND status='pending' ORDER BY created_at LIMIT 1) WHERE t.archived=0 AND coalesce(w.is_archived,0)=0 ORDER BY t.updated_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DashboardAgent{}
	for rows.Next() {
		var a DashboardAgent
		var children string
		if err := rows.Scan(&a.ID, &a.WorkspaceID, &a.Title, &a.Provider, &a.Model, &a.Status, &a.UpdatedAt, &a.Preview, &a.ApprovalID, &a.ApprovalKind, &children); err != nil {
			return nil, err
		}
		a.Children = json.RawMessage(children)
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) RecordCheckFailure(workspaceID, runID, title, body string) error {
	if workspaceID == "" || runID == "" {
		return errors.New("Check failure requires workspace and run IDs")
	}
	return s.TerminalEvent("checks.failed", map[string]string{"workspaceId": workspaceID, "id": runID, "title": title, "body": body})
}
