package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const activityTable = `CREATE TABLE IF NOT EXISTS activity(
id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
thread_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
created_at TEXT NOT NULL, read_at TEXT NOT NULL DEFAULT '', resolved_at TEXT NOT NULL DEFAULT '', tab_id TEXT NOT NULL DEFAULT '', cleared INTEGER NOT NULL DEFAULT 0);`

const activitySchema = activityTable + `CREATE INDEX IF NOT EXISTS activity_thread ON activity(thread_id);
CREATE INDEX IF NOT EXISTS activity_workspace_read ON activity(workspace_id,read_at);
CREATE TABLE IF NOT EXISTS service_activity(
id TEXT PRIMARY KEY, space_id TEXT NOT NULL, service TEXT NOT NULL, account_id TEXT NOT NULL, project_id TEXT NOT NULL, kind TEXT NOT NULL,
context TEXT NOT NULL, item TEXT NOT NULL, actor TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, url TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1,
created_at TEXT NOT NULL, read_at TEXT NOT NULL DEFAULT '', cleared INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS activity_inbox_order ON activity(rtrim(created_at,'Z') DESC,id DESC) WHERE cleared=0;
CREATE INDEX IF NOT EXISTS service_inbox_order ON service_activity(rtrim(created_at,'Z') DESC,id DESC) WHERE cleared=0;
CREATE INDEX IF NOT EXISTS activity_waiting ON activity(kind,resolved_at) WHERE cleared=0 AND kind IN ('approval','question');
CREATE INDEX IF NOT EXISTS service_inbox_unread ON service_activity(rtrim(created_at,'Z') DESC,id DESC) WHERE cleared=0 AND read_at='';
CREATE INDEX IF NOT EXISTS service_inbox_related ON service_activity(account_id,service,space_id,context,item) WHERE cleared=0;`

func initActivity(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var required bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM pragma_table_info('activity') WHERE name='workspace_id' AND "notnull"=1)`).Scan(&required); err != nil {
		return err
	}
	if required {
		if _, err := tx.Exec(`ALTER TABLE activity RENAME TO workspace_activity;` + activityTable + `
    INSERT INTO activity(rowid,id,workspace_id,thread_id,kind,title,body,created_at,read_at,resolved_at,tab_id,cleared)
    SELECT rowid,id,workspace_id,thread_id,kind,title,body,created_at,read_at,resolved_at,tab_id,cleared FROM workspace_activity;
    DROP TABLE workspace_activity;`); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(activitySchema); err != nil {
		return err
	}
	return tx.Commit()
}

func seedPendingActivity(db *sql.DB) error {
	_, err := db.Exec(`INSERT INTO activity(id,workspace_id,thread_id,kind,title,body,created_at,tab_id)
 SELECT 'approval:'||a.id,w.id,t.id,CASE WHEN a.kind='question' THEN 'question' ELSE 'approval' END,t.title,a.summary,a.created_at,'chat:'||t.id
 FROM approvals a JOIN threads t ON t.id=a.thread_id LEFT JOIN workspaces w ON w.id=t.workspace_id WHERE (w.id IS NOT NULL OR (t.repo='' AND t.workspace_id='')) AND a.status='pending' AND a.auto_decision='' ON CONFLICT(id) DO NOTHING`)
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
	Service     string `json:"service,omitempty"`
	SpaceID     string `json:"spaceId,omitempty"`
	AccountID   string `json:"accountId,omitempty"`
	ProjectID   string `json:"projectId,omitempty"`
	Context     string `json:"context,omitempty"`
	Item        string `json:"item,omitempty"`
	Actor       string `json:"actor,omitempty"`
	URL         string `json:"url,omitempty"`
	Count       int    `json:"count,omitempty"`
}

func (s *Store) Activities() ([]Activity, error) {
	rows, err := s.db.Query("SELECT id,coalesce(workspace_id,''),thread_id,kind,title,body,created_at,read_at,resolved_at,tab_id,coalesce((SELECT provider FROM threads WHERE id=activity.thread_id),'') FROM activity WHERE cleared=0 AND " + visibleWorkspaces + " ORDER BY created_at DESC,id")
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
	if err := rows.Err(); err != nil {
		return nil, err
	}
	services, err := s.serviceActivities()
	if err != nil {
		return nil, err
	}
	list = append(list, services...)
	slices.SortStableFunc(list, func(a, b Activity) int { return parseTime(b.CreatedAt).Compare(parseTime(a.CreatedAt)) })
	return list, nil
}

func (s *Store) UnreadActivity() (int, error) {
	var count int
	err := s.db.QueryRow("SELECT (SELECT count(*) FROM service_activity WHERE cleared=0 AND read_at='')+count(*) FROM activity WHERE cleared=0 AND read_at='' AND " + visibleWorkspaces).Scan(&count)
	return count, err
}

func (s *Store) ChangeActivity(action string, ids []string, workspace string) error {
	return s.ChangeActivityVersioned(action, ids, workspace, nil, "")
}

func (s *Store) ChangeActivityVersioned(action string, ids []string, workspace string, versions map[string]string, anchor string) error {
	var boundary inboxBoundary
	if action == "read-all" && anchor != "" {
		var err error
		boundary, err = parseBoundary(anchor)
		if err != nil {
			return err
		}
	}
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		now := formatTime(time.Now())
		var events []model.Event
		if action != "visit" {
			service, args, err := activityUpdate("service_activity", action, ids, now, versions)
			if err != nil {
				return nil, err
			}
			if action == "read-all" && anchor != "" {
				service += " AND rowid<=?"
				args = append(args, boundary.remote)
			}
			result, err := tx.Exec(service, args...)
			if err != nil {
				return nil, err
			}
			events, err = s.serviceActivityChanged(tx, action, result)
			if err != nil {
				return nil, err
			}
		}
		if action == "visit" {
			return s.updateActivity(tx, events, action, "UPDATE activity SET read_at=? WHERE read_at='' AND workspace_id=? AND cleared=0", now, workspace)
		}
		statement, args, err := activityUpdate("activity", action, ids, now, nil)
		if err != nil {
			return nil, err
		}
		if action == "read-all" {
			statement += " AND NOT " + pendingResponse + " AND " + visibleWorkspaces
			if anchor != "" {
				statement += " AND rowid<=?"
				args = append(args, boundary.local)
			}
		}
		return s.updateActivity(tx, events, action, statement, args...)
	})
	return err
}

func activityUpdate(table, action string, ids []string, now string, versions map[string]string) (string, []any, error) {
	prefix := "UPDATE " + table + " SET "
	var args []any
	match := "cleared=0"
	switch action {
	case "read-all":
		return prefix + "read_at=? WHERE read_at='' AND cleared=0", []any{now}, nil
	case "read", "unread":
		if action == "unread" {
			now = ""
		}
		prefix += "read_at=?"
		args = append(args, now)
	case "clear":
		prefix += "cleared=1"
	case "restore":
		prefix += "cleared=0"
		match = "cleared=1"
	default:
		return "", nil, errors.New("Unknown activity action")
	}
	query := prefix + " WHERE " + match + " AND id IN (SELECT value FROM json_each(?))"
	args = append(args, mustJSON(ids))
	if len(versions) > 0 {
		query += " AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE j.key=" + table + ".id AND j.value<>" + table + ".created_at)"
		args = append(args, mustJSON(versions))
	}
	return query, args, nil
}

func (s *Store) updateActivity(tx *sql.Tx, events []model.Event, action, query string, args ...any) ([]model.Event, error) {
	rows, err := tx.Query(query+" RETURNING coalesce(workspace_id,'')", args...)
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
		return events, nil
	}
	ev, err := s.catalogEvent(tx, "activity.updated", map[string]string{"action": action})
	if err != nil {
		return nil, err
	}
	return s.activityWorkspaceDots(tx, append(events, ev), touched)
}

func (s *Store) recoverApprovalActivity(tx *sql.Tx, events []model.Event) ([]model.Event, error) {
	return s.updateActivity(tx, events, "recover", `UPDATE activity
		SET resolved_at=a.resolved_at, read_at=a.resolved_at
		FROM approvals a
		WHERE activity.resolved_at='' AND activity.kind IN ('approval','question')
		AND activity.id='approval:'||a.id AND a.status='resolved' AND a.resolved_at<>''`)
}

func (s *Store) activityEvents(tx *sql.Tx, events []model.Event) ([]model.Event, error) {
	touched := map[string]bool{}
	for _, ev := range events {
		a := Activity{ThreadID: ev.ThreadID, CreatedAt: formatTime(ev.Time)}
		switch ev.Type {
		case model.EventThreadDeleted:
			var ws string
			err := tx.QueryRow("DELETE FROM activity WHERE thread_id=? RETURNING coalesce(workspace_id,'')", ev.ThreadID).Scan(&ws)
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
			if err = tx.QueryRow("SELECT coalesce(workspace_id,'') FROM activity WHERE id=?", "approval:"+approval.ID).Scan(&id); err != nil {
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
		case "checks.failed":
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
		var projectless bool
		if a.ThreadID != "" {
			err := tx.QueryRow("SELECT workspace_id,title,workspace_id='' AND repo='' AND worktree='' FROM threads WHERE id=?", a.ThreadID).Scan(&a.WorkspaceID, &a.Title, &projectless)
			if err != nil {
				return nil, err
			}
			a.TabID = "chat:" + a.ThreadID
		}
		if a.WorkspaceID == "" && !projectless {
			continue
		}
		r, err := tx.Exec("INSERT INTO activity(id,workspace_id,thread_id,kind,title,body,created_at,tab_id) VALUES(?,nullif(?,''),?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING", a.ID, a.WorkspaceID, a.ThreadID, a.Kind, a.Title, a.Body, a.CreatedAt, a.TabID)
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
		if id == "" {
			continue
		}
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
	Children        json.RawMessage `json:"children"`
	ID              string          `json:"id"`
	WorkspaceID     string          `json:"workspaceId"`
	Title           string          `json:"title"`
	Provider        string          `json:"provider"`
	Model           string          `json:"model"`
	Status          string          `json:"status"`
	UpdatedAt       string          `json:"updatedAt"`
	StartedAt       string          `json:"startedAt,omitempty"`
	WorkingAt       string          `json:"workingAt,omitempty"`
	Preview         string          `json:"preview"`
	PreviewKind     string          `json:"previewKind,omitempty"`
	ApprovalID      string          `json:"approvalId"`
	ApprovalKind    string          `json:"approvalKind"`
	ApprovalCommand string          `json:"approvalCommand,omitempty"`
}

func (s *Store) DashboardAgents() ([]DashboardAgent, error) {
	rows, err := s.db.Query(`
SELECT t.id,t.workspace_id,t.title,t.provider,t.model,t.status,t.updated_at,
  coalesce(a.created_at,turn.started_at,''),coalesce(turn.working_at,''),
  coalesce(a.summary,substr(coalesce(
    json_extract(step.payload_json,'$.command'),json_extract(step.payload_json,'$.changes[0].path'),
    json_extract(step.payload_json,'$.query'),json_extract(step.payload_json,'$.path'),
    json_extract(step.payload_json,'$.message'),json_extract(step.payload_json,'$.tool'),
    json_extract(step.payload_json,'$.name'),json_extract(step.payload_json,'$.title'),
    json_extract(step.payload_json,'$.text')),1,500),''),
  coalesce(step.kind,''),coalesce(a.id,''),coalesce(a.kind,''),coalesce(a.command,''),
  (SELECT json_group_array(json_object('id',id,'name',name,'status',status,'threadId',threadId,'workspaceId',workspaceId)) FROM (
    SELECT coalesce(c.key,i.id) id,
      coalesce(c.key,json_extract(i.payload_json,'$.name'),json_extract(i.payload_json,'$.tool'),json_extract(i.payload_json,'$.Tool'),'Agent') name,
      coalesce(json_extract(c.value,'$.status'),json_extract(c.value,'$.Status'),json_extract(i.payload_json,'$.status'),i.status) status,
      '' threadId,'' workspaceId,max(i.seq_order)
    FROM items i LEFT JOIN json_each(coalesce(json_extract(i.payload_json,'$.agentsStates'),json_extract(i.payload_json,'$.AgentsStates'))) c ON c.type='object'
    WHERE i.kind='subagent' AND i.turn_id=turn.id GROUP BY coalesce(c.key,i.id)
    UNION ALL
    SELECT d.id,ct.title,d.status,ct.id,ct.workspace_id,0 FROM orch_dispatches d
    JOIN orch_runs r ON r.id=d.runId JOIN threads ct ON ct.id=d.threadId WHERE r.coordinator=t.id))
FROM threads t
JOIN workspaces w ON w.id=t.workspace_id
LEFT JOIN turns turn ON turn.id=(SELECT id FROM turns WHERE thread_id=t.id ORDER BY turn_index DESC LIMIT 1)
LEFT JOIN approvals a ON a.id=(SELECT id FROM approvals WHERE thread_id=t.id AND status='pending' ORDER BY created_at LIMIT 1)
LEFT JOIN items step ON step.id=CASE WHEN a.id IS NULL THEN coalesce(
  CASE
    WHEN t.status IN ('running','starting') THEN
      (SELECT id FROM items WHERE turn_id=turn.id AND status='in_progress'
       AND kind IN ('command','file_change','read','search','mcp_tool','web','subagent','plan') ORDER BY seq_order DESC LIMIT 1)
    WHEN t.status IN ('failed','paused') THEN
      (SELECT id FROM items WHERE turn_id=turn.id AND kind='error' ORDER BY seq_order DESC LIMIT 1)
  END,
  (SELECT id FROM items WHERE turn_id=turn.id AND kind IN ('assistant_message','user_message') ORDER BY seq_order DESC LIMIT 1)
) END
WHERE t.archived=0 AND coalesce(w.is_archived,0)=0 ORDER BY t.updated_at DESC,t.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DashboardAgent{}
	for rows.Next() {
		var a DashboardAgent
		var children string
		if err := rows.Scan(&a.ID, &a.WorkspaceID, &a.Title, &a.Provider, &a.Model, &a.Status, &a.UpdatedAt,
			&a.StartedAt, &a.WorkingAt, &a.Preview, &a.PreviewKind, &a.ApprovalID, &a.ApprovalKind, &a.ApprovalCommand, &children); err != nil {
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

func (s *Store) JiraProjects() (map[string][]string, error) {
	rows, err := s.db.Query(`SELECT DISTINCT project_id,substr(key,1,instr(key,'-')-1) FROM (
 SELECT w.project_id project_id,json_extract(t.meta_json,'$.issue.key') key FROM threads t JOIN workspaces w ON w.id=t.workspace_id
 UNION ALL SELECT w.project_id,json_extract(item.value,'$.identifier') FROM workspaces w,json_each(w.data,'$.linkedItems') item WHERE lower(json_extract(item.value,'$.provider'))='jira'
) WHERE instr(key,'-')>1`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	projects := map[string][]string{}
	for rows.Next() {
		var id, key string
		if err := rows.Scan(&id, &key); err != nil {
			return nil, err
		}
		projects[id] = append(projects[id], key)
	}
	return projects, rows.Err()
}
