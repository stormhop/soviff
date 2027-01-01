package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const ApplicationScope = "@app"
const ScratchScope = "@scratch"

const projectChatScope = ` FROM threads t
 LEFT JOIN workspaces w ON w.id=t.workspace_id
 LEFT JOIN projects p ON p.id=w.project_id
 WHERE t.archived=0 AND (
  (?1='` + ApplicationScope + `' AND t.workspace_id='' AND t.repo='' AND t.worktree='')
  OR (p.id IS NOT NULL AND p.hidden_at IS NULL AND w.is_archived=0
   AND json_extract(w.data,'$.hiddenAt') IS NULL
   AND (?1='` + ApplicationScope + `' OR (p.id=?1 AND json_extract(p.data,'$.task') IS NULL AND COALESCE(json_extract(w.data,'$.taskId'),'')=''))
   AND (COALESCE(json_extract(w.data,'$.taskId'),'')='' OR EXISTS (SELECT 1 FROM projects task WHERE task.id=json_extract(w.data,'$.taskId') AND task.hidden_at IS NULL)))
 )`

const projectChatStatus = "SELECT t.status" + projectChatScope + " AND t.id=?"

func (s *Store) ProjectChatStatus(ctx context.Context, projectID, threadID string) (model.ThreadStatus, error) {
	var status model.ThreadStatus
	err := s.db.QueryRowContext(ctx, projectChatStatus, projectID, threadID).Scan(&status)
	return status, err
}

func (s *Store) AlertPending(ctx context.Context, project, activity string) (bool, error) {
	var pending bool
	err := s.db.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1"+projectChatScope+` AND t.id=(SELECT thread_id FROM activity WHERE id=?2 AND cleared=0 AND read_at='' AND resolved_at='')
 AND NOT COALESCE(json_extract(t.meta_json,'$.notificationsMuted'),json_extract(w.data,'$.isMuted'),0))`, project, activity).Scan(&pending)
	return pending, err
}

type ChatFile struct {
	Path    string `json:"path"`
	Added   int    `json:"added"`
	Deleted int    `json:"deleted"`
}

type ChatMessage struct {
	ID     string           `json:"id"`
	Kind   model.ItemKind   `json:"kind"`
	Status model.ItemStatus `json:"status"`
	Text   string           `json:"text"`
	Detail string           `json:"detail,omitempty"`
	Files  []ChatFile       `json:"files,omitempty"`
}

type PendingApproval struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
}

type ChatState struct {
	Turn      string             `json:"turn"`
	Queued    int                `json:"queued"`
	Mode      string             `json:"mode"`
	Model     string             `json:"model"`
	Effort    string             `json:"effort"`
	More      bool               `json:"more"`
	Status    model.ThreadStatus `json:"status"`
	Items     []ChatMessage      `json:"items"`
	Approvals []PendingApproval  `json:"approvals"`
}

type ChatDelta struct {
	Seq    uint64                   `json:"seq"`
	Type   model.EventType          `json:"type"`
	ItemID string                   `json:"itemId"`
	Data   model.ItemDeltaEventData `json:"data"`
}

type ChatSync struct {
	ThreadID string      `json:"threadId"`
	Seq      uint64      `json:"seq"`
	Snapshot *ChatState  `json:"snapshot,omitempty"`
	Events   []ChatDelta `json:"events,omitempty"`
}

func (s *Store) SyncProjectChat(ctx context.Context, project, thread string, since uint64) (ChatSync, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return ChatSync{}, err
	}
	defer tx.Rollback()
	var state ChatState
	if err := tx.QueryRowContext(ctx, projectChatStatus, project, thread).Scan(&state.Status); err != nil {
		return ChatSync{}, err
	}
	result := ChatSync{ThreadID: thread}
	if err := tx.QueryRowContext(ctx, "SELECT COALESCE(MAX(seq),0) FROM events WHERE thread_id=?", thread).Scan(&result.Seq); err != nil {
		return ChatSync{}, err
	}
	if since != 0 && since == result.Seq {
		return result, nil
	}
	if since != 0 && since < result.Seq {
		rows, err := replay(tx, since-1, thread, 129)
		if err != nil {
			return ChatSync{}, err
		}
		if len(rows) > 0 && rows[0].Seq == since && rows[len(rows)-1].Seq == result.Seq {
			events, ok, err := messageDeltas(ctx, tx, thread, rows[1:])
			if err != nil {
				return ChatSync{}, err
			}
			if ok {
				result.Events = events
				return result, nil
			}
		}
	}
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE((SELECT id FROM turns WHERE thread_id=t.id ORDER BY turn_index DESC,rowid DESC LIMIT 1),''),(SELECT COUNT(*) FROM queue WHERE thread_id=t.id),COALESCE(json_extract(settings_json,'$.mode'),''),COALESCE(model,''),COALESCE(json_extract(settings_json,'$.effort'),'') FROM threads t WHERE t.id=?`, thread).Scan(&state.Turn, &state.Queued, &state.Mode, &state.Model, &state.Effort); err != nil {
		return ChatSync{}, err
	}
	state.Items, state.More, err = readerItems(tx, thread, "")
	if err != nil {
		return ChatSync{}, err
	}
	state.Approvals, err = readRecords[PendingApproval](tx, `SELECT json_object('id',id,'kind',kind) FROM approvals WHERE thread_id=? AND status='pending' ORDER BY created_at,id`, thread)
	if err != nil {
		return ChatSync{}, err
	}
	result.Snapshot = &state
	return result, nil
}

func messageDeltas(ctx context.Context, tx *sql.Tx, thread string, rows []model.Event) ([]ChatDelta, bool, error) {
	var events []ChatDelta
	known := map[string]bool{}
	for _, ev := range rows {
		if ev.Type != model.EventItemDelta || ev.ThreadID != thread {
			return nil, false, nil
		}
		allowed, found := known[ev.ItemID]
		if !found {
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM items WHERE thread_id=? AND id=? AND kind IN ('user_message','assistant_message'))`, thread, ev.ItemID).Scan(&allowed); err != nil {
				return nil, false, err
			}
			known[ev.ItemID] = allowed
		}
		if !allowed {
			continue
		}
		d := ChatDelta{Seq: ev.Seq, Type: ev.Type, ItemID: ev.ItemID}
		if json.Unmarshal(ev.Data, &d.Data) != nil || d.Data.Delta == "" {
			return nil, false, nil
		}
		events = append(events, d)
	}
	return events, true, nil
}

type ReaderChat struct {
	Repository string             `json:"repository,omitempty"`
	Owner      string             `json:"owner"`
	ID         string             `json:"id"`
	Title      string             `json:"title"`
	Workspace  string             `json:"workspace"`
	Branch     string             `json:"branch"`
	Provider   string             `json:"provider"`
	Status     model.ThreadStatus `json:"status"`
	Updated    string             `json:"updated"`
	Mode       string             `json:"mode"`
	Approval   string             `json:"approval,omitempty"`
}

type ReaderFolder struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Task  bool   `json:"task"`
	Space string `json:"space,omitempty"`
}

type ReaderProject struct {
	Projects []ReaderFolder `json:"projects,omitempty"`
	ID       string         `json:"id"`
	Name     string         `json:"name"`
	Chats    []ReaderChat   `json:"chats"`
}

func (s *Store) ReaderProject(ctx context.Context, id string) (ReaderProject, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return ReaderProject{}, err
	}
	defer tx.Rollback()
	p := ReaderProject{ID: id}
	if id == ApplicationScope {
		p.Name = "Soviff"
		p.Projects, err = readRecords[ReaderFolder](tx, `SELECT json_object('id',id,'name',json_extract(data,'$.displayName'),'space',json_extract(data,'$.spaceId'),'task',json(CASE WHEN json_extract(data,'$.task') IS NULL THEN 'false' ELSE 'true' END)) FROM projects WHERE hidden_at IS NULL ORDER BY sort_order,added_at,id`)
	} else {
		err = tx.QueryRowContext(ctx, `SELECT COALESCE(json_extract(data,'$.displayName'),'') FROM projects WHERE id=? AND hidden_at IS NULL AND json_extract(data,'$.task') IS NULL`, id).Scan(&p.Name)
	}
	if err != nil {
		return ReaderProject{}, err
	}
	p.Chats, err = readRecords[ReaderChat](tx, `SELECT json_object('id',t.id,'title',t.title,'workspace',COALESCE(w.id,'@scratch'),
 'repository',CASE WHEN COALESCE(json_extract(w.data,'$.taskId'),'')<>'' THEN json_extract(p.data,'$.displayName') ELSE '' END,
 'owner',COALESCE(NULLIF(json_extract(w.data,'$.taskId'),''),p.id,'@scratch'),
 'branch',COALESCE(NULLIF(json_extract(w.data,'$.branch'),''),NULLIF(t.branch,''),json_extract(w.data,'$.displayName'),''),
 'provider',t.provider,'status',CASE WHEN EXISTS (SELECT 1 FROM approvals WHERE thread_id=t.id AND status='pending') THEN 'waiting_approval' ELSE t.status END,
 'updated',t.updated_at,'mode',COALESCE(json_extract(t.settings_json,'$.mode'),''),
 'approval',COALESCE((SELECT id FROM approvals WHERE thread_id=t.id AND status='pending' AND kind<>'question' ORDER BY created_at,id LIMIT 1),''))`+projectChatScope+" ORDER BY t.updated_at DESC,t.id", id)
	return p, err
}

const readerTools = `'command','read','search','web','mcp_tool'`

func readerItems(tx *sql.Tx, thread, before string) ([]ChatMessage, bool, error) {
	const size = 100
	args := []any{thread}
	where := ""
	if before != "" {
		where = " AND (seq_order,rowid)<(SELECT seq_order,rowid FROM items WHERE thread_id=? AND id=?)"
		args = append(args, thread, before)
	}
	items, err := readRecords[ChatMessage](tx, `SELECT json_object('id',id,'kind',kind,'status',status,
 'text',CASE WHEN kind IN ('user_message','assistant_message') THEN COALESCE(json_extract(payload_json,'$.text'),'') WHEN kind='error' THEN COALESCE(json_extract(payload_json,'$.message'),'') ELSE '' END,
 'detail',substr(CASE kind
  WHEN 'command' THEN COALESCE(NULLIF(json_extract(payload_json,'$.target'),''),json_extract(payload_json,'$.command'),'')
  WHEN 'read' THEN COALESCE(json_extract(payload_json,'$.path'),'')
  WHEN 'search' THEN COALESCE(json_extract(payload_json,'$.query'),'')
  WHEN 'web' THEN COALESCE(NULLIF(json_extract(payload_json,'$.query'),''),json_extract(payload_json,'$.url'),'')
  WHEN 'mcp_tool' THEN COALESCE(json_extract(payload_json,'$.tool'),'')
  ELSE '' END,1,300),
 'files',CASE WHEN kind='file_change' THEN json((SELECT json_group_array(json_object('path',json_extract(value,'$.path'),'added',COALESCE(json_extract(value,'$.added'),0),'deleted',COALESCE(json_extract(value,'$.deleted'),0))) FROM json_each(payload_json,'$.changes') WHERE key<40)) ELSE json('[]') END)
 FROM items WHERE thread_id=? AND kind IN ('user_message','assistant_message','file_change','error',`+readerTools+")"+where+" ORDER BY seq_order DESC,rowid DESC LIMIT ?", append(args, size+1)...)
	if err != nil {
		return nil, false, err
	}
	more := len(items) > size
	if more {
		items = items[:size]
	}
	slices.Reverse(items)
	return items, more, nil
}

type ReaderHistory struct {
	Items []ChatMessage `json:"items"`
	More  bool          `json:"more"`
}

func (s *Store) ReaderHistory(ctx context.Context, project, thread, before string) (ReaderHistory, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return ReaderHistory{}, err
	}
	defer tx.Rollback()
	var status model.ThreadStatus
	if err := tx.QueryRowContext(ctx, projectChatStatus, project, thread).Scan(&status); err != nil {
		return ReaderHistory{}, err
	}
	var page ReaderHistory
	page.Items, page.More, err = readerItems(tx, thread, before)
	return page, err
}

func (s *Store) ReaderOutput(ctx context.Context, project, thread, item string) (string, error) {
	var text string
	err := s.db.QueryRowContext(ctx, `SELECT COALESCE(json_extract(i.payload_json,'$.output'),'') FROM items i WHERE i.thread_id IN (SELECT t.id`+projectChatScope+` AND t.id=?) AND i.id=? AND i.kind IN (`+readerTools+`)`, project, thread, item).Scan(&text)
	return text, err
}

func (s *Store) ProjectIssues(project string) ([]model.LinkedIssue, error) {
	return readRecords[model.LinkedIssue](s.db, `SELECT DISTINCT json_extract(t.meta_json,'$.issue')`+projectChatScope+` AND json_extract(t.meta_json,'$.issue.key') IS NOT NULL LIMIT 20`, project)
}
