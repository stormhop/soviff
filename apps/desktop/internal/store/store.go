package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	_ "modernc.org/sqlite"
)

const DefaultMaxEventsPerThread = 10000

var ErrNotFound = errors.New("Not found")
var ErrAlreadyResolved = errors.New("Approval is no longer pending")

type Store struct {
	mu                 sync.Mutex
	db                 *sql.DB
	hub                *Hub
	MaxEventsPerThread int
}

func Open(path string) (*Store, error) {
	if path != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return nil, err
		}
		if f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600); err == nil {
			_ = f.Close()
			_ = os.Chmod(path, 0o600)
		}
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	pragmas := []string{
		"PRAGMA journal_mode=WAL;",
		"PRAGMA synchronous=NORMAL;",
		"PRAGMA foreign_keys=ON;",
		"PRAGMA busy_timeout=5000;",
	}
	for _, p := range pragmas {
		if _, err := db.Exec(p); err != nil {
			db.Close()
			return nil, err
		}
	}
	if err := initSchema(db); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{
		db:                 db,
		hub:                NewHub(),
		MaxEventsPerThread: DefaultMaxEventsPerThread,
	}, nil
}

func initSchema(db *sql.DB) error {
	ddl := []string{orchestration.Schema, commentSchema,
		`CREATE TABLE IF NOT EXISTS quick_commands(id TEXT PRIMARY KEY,scope TEXT NOT NULL,kind TEXT NOT NULL,label TEXT NOT NULL,text TEXT NOT NULL,sort_order INTEGER NOT NULL,enter_key INTEGER NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS commit_templates(id TEXT PRIMARY KEY,scope TEXT NOT NULL,label TEXT NOT NULL,text TEXT NOT NULL,mode TEXT NOT NULL DEFAULT 'replace',pinned INTEGER NOT NULL DEFAULT 0,sort_order INTEGER NOT NULL DEFAULT 0)`,
		`CREATE INDEX IF NOT EXISTS idx_commit_templates_scope ON commit_templates(scope, pinned DESC, sort_order ASC, label ASC);`,
		`CREATE TABLE IF NOT EXISTS workspace_layouts (workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE, layout_json TEXT NOT NULL, updated_at TEXT NOT NULL);`,
		`CREATE TABLE IF NOT EXISTS threads (
			id TEXT PRIMARY KEY,
			repo TEXT NOT NULL,
			worktree TEXT NOT NULL DEFAULT '',
			branch TEXT NOT NULL DEFAULT '',
			base_commit TEXT NOT NULL DEFAULT '',
			title TEXT NOT NULL DEFAULT '',
			provider TEXT NOT NULL DEFAULT '',
			model TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'idle',
			settings_json TEXT NOT NULL DEFAULT '{}',
			usage_json TEXT NOT NULL DEFAULT '{}',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			archived INTEGER NOT NULL DEFAULT 0,
			remote_id TEXT NOT NULL DEFAULT '',
			messages_json TEXT NOT NULL DEFAULT '[]'
		);`,
		`CREATE INDEX IF NOT EXISTS idx_threads_repo_updated ON threads(repo, updated_at DESC);`,
		`CREATE TABLE IF NOT EXISTS chat_teams (
   thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
   binding TEXT NOT NULL, confirmed_model TEXT NOT NULL DEFAULT ''
  );`,
		`CREATE TABLE IF NOT EXISTS thread_reads (
            thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
            seq INTEGER NOT NULL
        );`,
		`CREATE TABLE IF NOT EXISTS thread_attention (
			thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
			seq INTEGER NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS chat_account_bindings (
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    provider TEXT NOT NULL, account_id TEXT NOT NULL,
    PRIMARY KEY(thread_id,provider)
  );`,
		`CREATE TABLE IF NOT EXISTS turns (
			id TEXT PRIMARY KEY,
			thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
			turn_index INTEGER NOT NULL,
			status TEXT NOT NULL DEFAULT 'running',
			started_at TEXT NOT NULL,
			working_at TEXT NOT NULL DEFAULT '',
			ended_at TEXT NOT NULL DEFAULT '',
			usage_json TEXT NOT NULL DEFAULT '{}',
			checkpoint_before TEXT NOT NULL DEFAULT '',
			checkpoint_after TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE TABLE IF NOT EXISTS provider_turns (
			local_turn TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
			remote_thread TEXT NOT NULL,
			remote_turn TEXT NOT NULL,
			PRIMARY KEY(local_turn,remote_thread)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_turns_thread ON turns(thread_id, turn_index ASC);`,
		`CREATE TABLE IF NOT EXISTS items (
			id TEXT PRIMARY KEY,
			thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
			turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
			seq_order INTEGER NOT NULL DEFAULT 0,
			kind TEXT NOT NULL,
			status TEXT NOT NULL,
			payload_json TEXT NOT NULL DEFAULT '{}'
		);`,
		`CREATE INDEX IF NOT EXISTS idx_items_thread ON items(thread_id, seq_order ASC);`,
		`CREATE INDEX IF NOT EXISTS idx_items_turn ON items(turn_id, seq_order ASC);`,
		`CREATE TABLE IF NOT EXISTS events (
			seq INTEGER PRIMARY KEY AUTOINCREMENT,
			thread_id TEXT NOT NULL DEFAULT '',
			turn_id TEXT NOT NULL DEFAULT '',
			item_id TEXT NOT NULL DEFAULT '',
			type TEXT NOT NULL,
			time TEXT NOT NULL,
			data_json TEXT NOT NULL DEFAULT '{}'
		);`,
		`CREATE INDEX IF NOT EXISTS idx_events_attention ON events(thread_id,seq) WHERE type IN ('turn.completed','approval.requested');`,
		`INSERT OR IGNORE INTO thread_attention(thread_id,seq) SELECT e.thread_id,max(e.seq) FROM events e JOIN threads t ON t.id=e.thread_id WHERE e.type IN ('turn.completed','approval.requested') GROUP BY e.thread_id;`,
		`CREATE INDEX IF NOT EXISTS idx_events_thread_seq ON events(thread_id, seq ASC);`,
		`CREATE INDEX IF NOT EXISTS idx_events_item_updated ON events(item_id) WHERE type='item.updated';`,
		`CREATE TABLE IF NOT EXISTS approvals (
			id TEXT PRIMARY KEY,
			thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
			turn_id TEXT NOT NULL DEFAULT '',
			item_id TEXT NOT NULL DEFAULT '',
			kind TEXT NOT NULL,
			tool TEXT NOT NULL DEFAULT '',
			summary TEXT NOT NULL DEFAULT '',
			command TEXT NOT NULL DEFAULT '',
			paths_json TEXT NOT NULL DEFAULT '[]',
			options_json TEXT NOT NULL DEFAULT '[]',
			status TEXT NOT NULL DEFAULT 'pending',
			decision TEXT NOT NULL DEFAULT '',
			auto_decision TEXT NOT NULL DEFAULT '',
			rule_json TEXT NOT NULL DEFAULT '{}',
			created_at TEXT NOT NULL,
			resolved_at TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE INDEX IF NOT EXISTS idx_approvals_thread ON approvals(thread_id, created_at ASC);`,
		`CREATE TABLE IF NOT EXISTS queue (
			id TEXT PRIMARY KEY,
			thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
			prompt TEXT NOT NULL,
			meta_json TEXT NOT NULL DEFAULT '{}',
			created_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_queue_thread ON queue(thread_id, created_at ASC);`,
		`CREATE TABLE IF NOT EXISTS checkpoints (
			id TEXT PRIMARY KEY,
			thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
			turn_id TEXT NOT NULL DEFAULT '',
			phase TEXT NOT NULL,
			ref TEXT NOT NULL,
			commit_hash TEXT NOT NULL,
			created_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS checkpoint_details (id TEXT PRIMARY KEY REFERENCES checkpoints(id) ON DELETE CASCADE, payload TEXT NOT NULL);`,
		`CREATE INDEX IF NOT EXISTS idx_checkpoints_thread ON checkpoints(thread_id, created_at ASC);`,
		`CREATE TABLE IF NOT EXISTS settings (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
	}
	for _, stmt := range ddl {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}
	for _, column := range []struct{ name, defaultValue string }{
		{"workspace_id", "''"}, {"target_branch", "''"}, {"outcome", "''"}, {"finish_cleanup", "'null'"}, {"meta_json", "'{}'"},
	} {
		var exists bool
		if err := db.QueryRow(`SELECT EXISTS(SELECT 1 FROM pragma_table_info('threads') WHERE name=?)`, column.name).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			if _, err := db.Exec("ALTER TABLE threads ADD COLUMN " + column.name + " TEXT NOT NULL DEFAULT " + column.defaultValue); err != nil {
				return err
			}
		}
	}
	if _, err := db.Exec(`CREATE INDEX IF NOT EXISTS idx_threads_active_workspace ON threads(workspace_id,status) WHERE archived=0`); err != nil {
		return err
	}
	_, _ = db.Exec(`ALTER TABLE turns ADD COLUMN working_at TEXT NOT NULL DEFAULT ''`)
	_, _ = db.Exec(`ALTER TABLE queue ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}'`)
	_, _ = db.Exec(`ALTER TABLE approvals ADD COLUMN tool TEXT NOT NULL DEFAULT ''`)
	_, _ = db.Exec(`ALTER TABLE approvals ADD COLUMN auto_decision TEXT NOT NULL DEFAULT ''`)
	_, _ = db.Exec(`ALTER TABLE approvals ADD COLUMN rule_json TEXT NOT NULL DEFAULT '{}'`)
	_, _ = db.Exec(`ALTER TABLE approvals ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}'`)
	_, _ = db.Exec(`ALTER TABLE orch_tasks ADD COLUMN stage TEXT NOT NULL DEFAULT ''`)
	if err := ensureTeamSchema(db); err != nil {
		return err
	}
	if err := initChatSearch(db); err != nil {
		return err
	}
	if err := migrateChatPermissions(db); err != nil {
		return err
	}
	if err := migrateChatTitles(db); err != nil {
		return err
	}
	if err := initWorkspaceSchema(db); err != nil {
		return err
	}
	if err := initUsageStats(db); err != nil {
		return err
	}
	if err := initActivity(db); err != nil {
		return err
	}
	return seedPendingActivity(db)
}

func (s *Store) Hub() *Hub {
	return s.hub
}

func (s *Store) Close() error {
	s.hub.Close()
	return s.db.Close()
}

func formatTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339Nano)
}

func parseTime(raw string) time.Time {
	if raw == "" {
		return time.Time{}
	}
	t, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		return time.Time{}
	}
	return t
}

func mustJSON(v any) string {
	if v == nil {
		return "{}"
	}
	if raw, ok := v.(json.RawMessage); ok {
		if len(raw) == 0 {
			return "{}"
		}
		return string(raw)
	}
	b, err := json.Marshal(v)
	if err != nil || len(b) == 0 {
		return "{}"
	}
	return string(b)
}

func (s *Store) appendEventTx(tx *sql.Tx, ev model.Event) (model.Event, error) {
	if ev.Time.IsZero() {
		ev.Time = time.Now().UTC()
	}
	dataStr := "{}"
	if len(ev.Data) > 0 {
		dataStr = string(ev.Data)
	} else {
		ev.Data = json.RawMessage("{}")
	}
	if ev.ItemID != "" && (ev.Type == model.EventItemUpdated || ev.Type == model.EventItemCompleted) {
		if _, err := tx.Exec(`DELETE FROM events WHERE item_id=? AND type='item.updated' AND thread_id=?`, ev.ItemID, ev.ThreadID); err != nil {
			return model.Event{}, err
		}
	}
	res, err := tx.Exec(
		`INSERT INTO events (thread_id, turn_id, item_id, type, time, data_json) VALUES (?, ?, ?, ?, ?, ?)`,
		ev.ThreadID, ev.TurnID, ev.ItemID, string(ev.Type), formatTime(ev.Time), dataStr,
	)
	if err != nil {
		return model.Event{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return model.Event{}, err
	}
	ev.Seq = uint64(id)
	if ev.ThreadID != "" && (ev.Type == model.EventApprovalRequested || ev.Type == model.EventTurnCompleted) {
		if _, err := tx.Exec(`INSERT INTO thread_attention(thread_id,seq) VALUES (?,?) ON CONFLICT(thread_id) DO UPDATE SET seq=excluded.seq`, ev.ThreadID, id); err != nil {
			return model.Event{}, err
		}
	}
	if ev.ThreadID != "" && s.MaxEventsPerThread > 0 && (ev.Type != model.EventItemDelta || ev.Seq%256 == 0) {
		if _, err := tx.Exec(
			`DELETE FROM events WHERE thread_id = ? AND seq <= (SELECT seq FROM events WHERE thread_id = ? ORDER BY seq DESC LIMIT 1 OFFSET ?)`,
			ev.ThreadID, ev.ThreadID, s.MaxEventsPerThread,
		); err != nil {
			return model.Event{}, err
		}
	}
	return ev, nil
}

func (s *Store) withTx(fn func(tx *sql.Tx) ([]model.Event, error)) ([]model.Event, error) {
	s.mu.Lock()
	tx, err := s.db.Begin()
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	events, err := fn(tx)
	if err == nil {
		events, err = s.workspaceThreadEvents(tx, events)
	}
	if err == nil {
		events, err = s.activityEvents(tx, events)
	}
	if err != nil {
		_ = tx.Rollback()
		s.mu.Unlock()
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if len(events) > 0 {
		s.hub.Publish(events...)
	}
	s.mu.Unlock()
	return events, nil
}

func (s *Store) CreateThread(t model.Thread) (model.Thread, model.Event, error) {
	return s.createThread(t, false, nil)
}
func (s *Store) CreateLegacyThread(t model.Thread) (model.Thread, model.Event, error) {
	return s.createThread(t, true, nil)
}
func (s *Store) createThread(t model.Thread, legacy bool, turns []ImportedTurn) (model.Thread, model.Event, error) {
	now := time.Now().UTC()
	if t.CreatedAt.IsZero() {
		t.CreatedAt = now
	}
	if t.UpdatedAt.IsZero() {
		t.UpdatedAt = t.CreatedAt
	}
	if t.Status == "" {
		t.Status = model.ThreadIdle
	}
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		events, err := s.insertThread(tx, &t, legacy, turns, now)
		if err == nil {
			outEv = events[len(events)-1]
		}
		return events, err
	})
	return t, outEv, err
}

func (s *Store) insertThread(tx *sql.Tx, t *model.Thread, legacy bool, turns []ImportedTurn, now time.Time) ([]model.Event, error) {
	var catalog []model.Event
	if legacy {
		id, err := ensureCheckout(tx, *t, now, func(kind model.EventType, value any) error {
			ev, err := s.catalogEvent(tx, kind, value)
			catalog = append(catalog, ev)
			return err
		})
		if err != nil {
			return nil, err
		}
		t.WorkspaceID = id
		t.WorkspacePath = t.Repo
		if t.Worktree != "" {
			t.WorkspacePath = t.Worktree
		}
	}
	if t.WorkspaceID != "" {
		var blocked bool
		if err := tx.QueryRow("SELECT json_extract(w.data,'$.hiddenAt') IS NOT NULL OR is_archived OR is_sleeping OR archived_checkout IS NOT NULL OR COALESCE(prunable,0) OR EXISTS(SELECT 1 FROM projects p WHERE p.id=w.project_id AND p.hidden_at IS NOT NULL) FROM workspaces w WHERE w.id=?", t.WorkspaceID).Scan(&blocked); err != nil {
			return nil, err
		}
		if blocked {
			return nil, errors.New("Workspace is unavailable")
		}
	}
	archived := 0
	if t.Archived {
		archived = 1
	}
	_, err := tx.Exec(
		`INSERT INTO threads (workspace_id, id, repo, worktree, branch, base_commit, target_branch, outcome, finish_cleanup, title, provider, model, status, settings_json, usage_json, created_at, updated_at, archived, remote_id, meta_json, messages_json)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]')`,
		t.WorkspaceID, t.ID, t.Repo, t.Worktree, t.Branch, t.BaseCommit, t.TargetBranch, t.Outcome, mustJSON(t.FinishCleanup), t.Title, t.Provider, t.Model,
		string(t.Status), mustJSON(t.Settings), mustJSON(t.Usage),
		formatTime(t.CreatedAt), formatTime(t.UpdatedAt), archived, t.RemoteID, encodeThreadMeta(*t),
	)
	if err != nil {
		return nil, err
	}
	if t.Team != nil {
		if err := insertTeamBinding(tx, *t); err != nil {
			return nil, err
		}
	}
	if err := insertImportedTurns(tx, t.ID, turns); err != nil {
		return nil, err
	}
	data, _ := json.Marshal(t)
	ev, err := s.appendEventTx(tx, model.Event{
		ThreadID: t.ID,
		Type:     model.EventThreadCreated,
		Time:     now,
		Data:     data,
	})
	if err != nil {
		return nil, err
	}

	return append(catalog, ev), nil
}

type threadMeta struct {
	CopiedHistory             bool               `json:"copiedHistory,omitempty"`
	Issue                     *model.LinkedIssue `json:"issue,omitempty"`
	Goal                      *model.ThreadGoal  `json:"goal,omitempty"`
	NotificationsMuted        *bool              `json:"notificationsMuted,omitempty"`
	QueuePaused               bool               `json:"queuePaused,omitempty"`
	QueuePauseReason          string             `json:"queuePauseReason,omitempty"`
	UsageLimitResetAt         string             `json:"usageLimitResetAt,omitempty"`
	UsageLimitWindow          string             `json:"usageLimitWindow,omitempty"`
	UsageLimitAccount         string             `json:"usageLimitAccount,omitempty"`
	UsageLimitAutoAt          string             `json:"usageLimitAutoAt,omitempty"`
	UsageLimitCancelledTurnID string             `json:"usageLimitCancelledTurnId,omitempty"`
}

func encodeThreadMeta(t model.Thread) string {
	return mustJSON(threadMeta{
		CopiedHistory:             t.CopiedHistory,
		Issue:                     t.Issue,
		Goal:                      t.Goal,
		NotificationsMuted:        t.NotificationsMuted,
		QueuePaused:               t.QueuePaused,
		QueuePauseReason:          t.QueuePauseReason,
		UsageLimitResetAt:         t.UsageLimitResetAt,
		UsageLimitWindow:          t.UsageLimitWindow,
		UsageLimitAccount:         t.UsageLimitAccount,
		UsageLimitAutoAt:          t.UsageLimitAutoAt,
		UsageLimitCancelledTurnID: t.UsageLimitCancelledTurnID,
	})
}

func applyThreadMeta(t *model.Thread, raw string) {
	if raw == "" || raw == "{}" {
		return
	}
	var m threadMeta
	if json.Unmarshal([]byte(raw), &m) != nil {
		return
	}
	t.CopiedHistory = m.CopiedHistory
	t.Issue = m.Issue
	t.Goal = m.Goal
	t.NotificationsMuted = m.NotificationsMuted
	t.QueuePaused = m.QueuePaused
	t.QueuePauseReason = m.QueuePauseReason
	t.UsageLimitResetAt = m.UsageLimitResetAt
	t.UsageLimitWindow = m.UsageLimitWindow
	t.UsageLimitAccount = m.UsageLimitAccount
	t.UsageLimitAutoAt = m.UsageLimitAutoAt
	t.UsageLimitCancelledTurnID = m.UsageLimitCancelledTurnID
}

type approvalMeta struct {
	DisplayName       string                     `json:"displayName,omitempty"`
	Description       string                     `json:"description,omitempty"`
	DecisionReason    string                     `json:"decisionReason,omitempty"`
	BlockedPath       string                     `json:"blockedPath,omitempty"`
	PersonOnly        bool                       `json:"personOnly,omitempty"`
	Subject           *model.ApprovalSubject     `json:"subject,omitempty"`
	StructuredOptions []model.ApprovalOption     `json:"structuredOptions,omitempty"`
	Questions         []model.StructuredQuestion `json:"questions,omitempty"`
	Answers           []model.QuestionAnswer     `json:"answers,omitempty"`
	Feedback          string                     `json:"feedback,omitempty"`
	ResolvedBy        string                     `json:"resolvedBy,omitempty"`
	Agent             string                     `json:"agent,omitempty"`
	AgentItemID       string                     `json:"agentItemId,omitempty"`
}

func encodeApprovalMeta(a model.Approval) string {
	return mustJSON(approvalMeta{
		DisplayName:       a.DisplayName,
		Description:       a.Description,
		DecisionReason:    a.DecisionReason,
		BlockedPath:       a.BlockedPath,
		PersonOnly:        a.PersonOnly,
		Subject:           a.Subject,
		StructuredOptions: a.StructuredOptions,
		Questions:         a.Questions,
		Answers:           a.Answers,
		Feedback:          a.Feedback,
		ResolvedBy:        a.ResolvedBy,
		Agent:             a.Agent,
		AgentItemID:       a.AgentItemID,
	})
}

func applyApprovalMeta(a *model.Approval, raw string) {
	if raw == "" || raw == "{}" {
		return
	}
	var m approvalMeta
	if json.Unmarshal([]byte(raw), &m) != nil {
		return
	}
	a.DisplayName = m.DisplayName
	a.Description = m.Description
	a.DecisionReason = m.DecisionReason
	a.BlockedPath = m.BlockedPath
	a.PersonOnly = m.PersonOnly
	a.Subject = m.Subject
	a.StructuredOptions = m.StructuredOptions
	a.Questions = m.Questions
	a.Answers = m.Answers
	a.Feedback = m.Feedback
	a.ResolvedBy = m.ResolvedBy
	a.Agent = m.Agent
	a.AgentItemID = m.AgentItemID
}

var threadReadColumns = orchestration.NeedsDecision("threads.id") + `,COALESCE((SELECT path FROM workspaces WHERE id=threads.workspace_id),''),workspace_id,id, repo, worktree, branch, base_commit, target_branch, outcome, finish_cleanup, title, provider, model, status, settings_json, usage_json, created_at, updated_at, archived, remote_id, meta_json,
 COALESCE((SELECT binding FROM chat_teams WHERE thread_id=threads.id),''),
 COALESCE((
		SELECT seq
		FROM thread_attention
		WHERE thread_id=threads.id
	), 0) > COALESCE((
		SELECT seq
		FROM thread_reads
		WHERE thread_id=threads.id
	), 0),
	COALESCE((
		SELECT sum(json_extract(file.value, '$.added'))
		FROM checkpoints c
		JOIN turns t ON t.id=c.turn_id
		JOIN checkpoint_details d ON d.id=c.id, json_each(d.payload, '$.files') file
		WHERE c.thread_id=threads.id AND c.phase='after' AND t.status!='reverted'
	), 0),
	COALESCE((
		SELECT sum(json_extract(file.value, '$.deleted'))
		FROM checkpoints c
		JOIN turns t ON t.id=c.turn_id
		JOIN checkpoint_details d ON d.id=c.id, json_each(d.payload, '$.files') file
		WHERE c.thread_id=threads.id AND c.phase='after' AND t.status!='reverted'
	), 0),
	EXISTS(
		SELECT 1
		FROM checkpoints c
		JOIN turns t ON t.id=c.turn_id
		JOIN checkpoint_details d ON d.id=c.id, json_each(d.payload, '$.files') file
		WHERE c.thread_id=threads.id AND c.phase='after' AND t.status!='reverted'
	),
	COALESCE((
		SELECT json_extract(d.payload, '$.branch')
		FROM checkpoints c
		JOIN turns t ON t.id=c.turn_id
		JOIN checkpoint_details d ON d.id=c.id
		WHERE c.thread_id=threads.id AND c.phase='after' AND t.status!='reverted'
			AND COALESCE(json_extract(d.payload, '$.branch'), '') != ''
		ORDER BY c.created_at DESC
		LIMIT 1
	), ''), COALESCE((SELECT ended_at FROM turns WHERE thread_id=threads.id ORDER BY turn_index DESC LIMIT 1),'')`

func (s *Store) MarkThreadRead(id string, seq uint64) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		return s.withWorkspaceStatus(tx, id, func() ([]model.Event, error) {
			_, err := tx.Exec(`INSERT INTO thread_reads(thread_id,seq) VALUES (?,min(?,(SELECT COALESCE(max(seq),0) FROM events)))
        ON CONFLICT(thread_id) DO UPDATE SET seq=max(thread_reads.seq,excluded.seq)`, id, seq)
			if err != nil {
				return nil, err
			}
			return s.updateActivity(tx, nil, "read", "UPDATE activity SET read_at=? WHERE workspace_id IS NULL AND thread_id=? AND cleared=0 AND read_at=''", formatTime(time.Now()), id)
		})
	})
	return err
}

func scanThreadRow(scanner interface{ Scan(...any) error }) (model.Thread, error) {
	var t model.Thread
	var status, settingsJSON, usageJSON, createdAt, updatedAt, cleanupJSON, metaJSON, teamJSON string
	var archived int
	if err := scanner.Scan(
		&t.NeedsDecision, &t.WorkspacePath, &t.WorkspaceID, &t.ID, &t.Repo, &t.Worktree, &t.Branch, &t.BaseCommit, &t.TargetBranch, &t.Outcome, &cleanupJSON, &t.Title,
		&t.Provider, &t.Model, &status, &settingsJSON, &usageJSON,
		&createdAt, &updatedAt, &archived, &t.RemoteID, &metaJSON, &teamJSON, &t.Unread, &t.Added, &t.Deleted, &t.HasChanges, &t.LastCheckoutBranch, &t.LastTurnEndedAt,
	); err != nil {
		return model.Thread{}, err
	}
	if err := json.Unmarshal([]byte(cleanupJSON), &t.FinishCleanup); err != nil {
		return model.Thread{}, err
	}
	t.Status = model.ThreadStatus(status)
	_ = json.Unmarshal([]byte(settingsJSON), &t.Settings)
	_ = json.Unmarshal([]byte(usageJSON), &t.Usage)
	applyThreadMeta(&t, metaJSON)
	if teamJSON != "" {
		var binding teamBinding
		if err := json.Unmarshal([]byte(teamJSON), &binding); err != nil {
			return model.Thread{}, err
		}
		t.Team, t.TeamRole, t.TeamParentID = binding.Team, binding.Role, binding.ParentID
	}
	t.CreatedAt = parseTime(createdAt)
	t.UpdatedAt = parseTime(updatedAt)
	t.Archived = archived != 0
	return t, nil
}

func loadThreadTx(tx *sql.Tx, id string) (model.Thread, error) {
	row := tx.QueryRow(
		`SELECT `+threadReadColumns+`
		 FROM threads WHERE id = ?`, id,
	)
	t, err := scanThreadRow(row)
	if errors.Is(err, sql.ErrNoRows) {
		return model.Thread{}, ErrNotFound
	}
	return t, err
}

func (s *Store) UpdateThread(id string, mutate func(t *model.Thread) error) (model.Thread, model.Event, error) {
	var updated model.Thread
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		t, err := loadThreadTx(tx, id)
		if err != nil {
			return nil, err
		}
		wasArchived := t.Archived
		if err := mutate(&t); err != nil {
			return nil, err
		}
		if wasArchived && !t.Archived && t.WorkspaceID == "" && !t.IsProjectless() {
			if err := restoreChatWorkspace(tx, &t); err != nil {
				return nil, err
			}
		}
		t.UpdatedAt = time.Now().UTC()
		archived := 0
		if t.Archived {
			archived = 1
		}
		_, err = tx.Exec(
			`UPDATE threads SET worktree=?, branch=?, base_commit=?, target_branch=?, outcome=?, finish_cleanup=?, title=?, provider=?, model=?, status=?, settings_json=?, usage_json=?, updated_at=?, archived=?, remote_id=?, meta_json=? WHERE id=?`,
			t.Worktree, t.Branch, t.BaseCommit, t.TargetBranch, t.Outcome, mustJSON(t.FinishCleanup), t.Title, t.Provider, t.Model, string(t.Status),
			mustJSON(t.Settings), mustJSON(t.Usage), formatTime(t.UpdatedAt), archived, t.RemoteID, encodeThreadMeta(t), t.ID,
		)
		if err != nil {
			return nil, err
		}
		data, _ := json.Marshal(t)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: t.ID,
			Type:     model.EventThreadUpdated,
			Time:     t.UpdatedAt,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		updated = t
		outEv = ev
		return []model.Event{ev}, nil
	})
	return updated, outEv, err
}

func (s *Store) SetThreadStatus(id string, status model.ThreadStatus) (model.Event, error) {
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		now := time.Now().UTC()
		res, err := tx.Exec(`UPDATE threads SET status=?, updated_at=? WHERE id=?`, string(status), formatTime(now), id)
		if err != nil {
			return nil, err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return nil, ErrNotFound
		}
		data, _ := json.Marshal(model.ThreadStatusEventData{Status: status})
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: id,
			Type:     model.EventThreadStatus,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		return []model.Event{ev}, nil
	})
	return outEv, err
}

func (s *Store) UpdateThreadRemoteID(id, remoteID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`UPDATE threads SET remote_id=? WHERE id=?`, remoteID, id)
	return err
}

func (s *Store) SaveThreadMessages(id string, msgs []json.RawMessage) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if msgs == nil {
		msgs = []json.RawMessage{}
	}
	b, err := json.Marshal(msgs)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`UPDATE threads SET messages_json=? WHERE id=?`, string(b), id)
	return err
}

func (s *Store) LoadThreadMessages(id string) ([]json.RawMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var raw string
	err := s.db.QueryRow(`SELECT messages_json FROM threads WHERE id=?`, id).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	var msgs []json.RawMessage
	if err := json.Unmarshal([]byte(raw), &msgs); err != nil {
		return []json.RawMessage{}, nil
	}
	return msgs, nil
}

func (s *Store) DeleteThread(id string) (model.Event, error) {
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var workspaceID string
		if err := tx.QueryRow("SELECT workspace_id FROM threads WHERE id=?", id).Scan(&workspaceID); errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		} else if err != nil {
			return nil, err
		}
		res, err := tx.Exec(`DELETE FROM threads WHERE id=?`, id)
		if err != nil {
			return nil, err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return nil, ErrNotFound
		}
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: id,
			Type:     model.EventThreadDeleted,
			Time:     time.Now().UTC(),
			Data:     json.RawMessage(`{}`),
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		if workspaceID != "" {
			w, err := readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", workspaceID))
			if err != nil {
				return nil, err
			}
			update, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, w)
			return []model.Event{ev, update}, err
		}
		return []model.Event{ev}, nil
	})
	return outEv, err
}

func (s *Store) StartTurn(turn model.Turn, userItem model.Item, provider, modelName string, settings model.TurnSettings) (model.Turn, []model.Event, error) {
	return s.StartBoundTurn(turn, userItem, provider, modelName, settings, nil)
}
func (s *Store) StartBoundTurn(turn model.Turn, userItem model.Item, provider, modelName string, settings model.TurnSettings, binding *model.Thread) (model.Turn, []model.Event, error) {
	now := time.Now().UTC()
	if turn.StartedAt.IsZero() {
		turn.StartedAt = now
	}
	if turn.Status == "" {
		turn.Status = "running"
	}
	workingAt := ""
	if !turn.WorkingAt.IsZero() {
		workingAt = formatTime(turn.WorkingAt)
	}
	var outTurn model.Turn
	events, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var evs []model.Event
		if binding != nil {
			if binding.Team != nil {
				if err := verifyTeamVersion(tx, binding.Team); err != nil {
					return nil, err
				}
			} else if !binding.IsProjectless() || !binding.CreatedAt.IsZero() {
				return nil, errors.New("Invalid chat binding")
			}
			if binding.CreatedAt.IsZero() {
				binding.CreatedAt, binding.UpdatedAt = now, now
				binding.Status = model.ThreadIdle
				created, err := s.insertThread(tx, binding, false, nil, now)
				if err != nil {
					return nil, err
				}
				evs = append(evs, created...)
			} else {
				if err := insertTeamBinding(tx, *binding); err != nil {
					return nil, err
				}
				if _, err := tx.Exec("UPDATE threads SET title=? WHERE id=?", binding.Title, binding.ID); err != nil {
					return nil, err
				}
			}
		}
		var maxIdx int
		if err := tx.QueryRow(`SELECT COALESCE(MAX(turn_index), 0) FROM turns WHERE thread_id=?`, turn.ThreadID).Scan(&maxIdx); err != nil {
			return nil, err
		}
		if turn.Index <= 0 {
			turn.Index = maxIdx + 1
		}
		if _, err := tx.Exec(
			`UPDATE threads SET status=?, provider=?, model=?, settings_json=?, updated_at=? WHERE id=?`,
			string(model.ThreadRunning), provider, modelName, mustJSON(settings), formatTime(now), turn.ThreadID,
		); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(
			`INSERT INTO turns (id, thread_id, turn_index, status, started_at, working_at, ended_at, usage_json, checkpoint_before, checkpoint_after)
			 VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?)`,
			turn.ID, turn.ThreadID, turn.Index, turn.Status, formatTime(turn.StartedAt), workingAt,
			mustJSON(turn.Usage), turn.CheckpointBefore, turn.CheckpointAfter,
		); err != nil {
			return nil, err
		}

		statusData, _ := json.Marshal(model.ThreadStatusEventData{
			Status: model.ThreadRunning, Provider: provider, Model: &modelName, Settings: &settings,
		})
		evStatus, err := s.appendEventTx(tx, model.Event{
			ThreadID: turn.ThreadID,
			TurnID:   turn.ID,
			Type:     model.EventThreadStatus,
			Time:     now,
			Data:     statusData,
		})
		if err != nil {
			return nil, err
		}
		evs = append(evs, evStatus)

		turnData, _ := json.Marshal(turn)
		evTurn, err := s.appendEventTx(tx, model.Event{
			ThreadID: turn.ThreadID,
			TurnID:   turn.ID,
			Type:     model.EventTurnStarted,
			Time:     now,
			Data:     turnData,
		})
		if err != nil {
			return nil, err
		}
		evs = append(evs, evTurn)

		if userItem.ID != "" {
			if userItem.TurnID == "" {
				userItem.TurnID = turn.ID
			}
			if userItem.Status == "" {
				userItem.Status = model.ItemCompleted
			}
			if _, err := tx.Exec(
				`INSERT INTO items (id, thread_id, turn_id, seq_order, kind, status, payload_json)
				 VALUES (?, ?, ?, (SELECT COALESCE(MAX(seq_order), 0) + 1 FROM items WHERE thread_id=?), ?, ?, ?)`,
				userItem.ID, turn.ThreadID, userItem.TurnID, turn.ThreadID,
				string(userItem.Kind), string(userItem.Status), mustJSON(userItem.Payload),
			); err != nil {
				return nil, err
			}
			itemData, _ := json.Marshal(userItem)
			evItemStart, err := s.appendEventTx(tx, model.Event{
				ThreadID: turn.ThreadID,
				TurnID:   turn.ID,
				ItemID:   userItem.ID,
				Type:     model.EventItemStarted,
				Time:     now,
				Data:     itemData,
			})
			if err != nil {
				return nil, err
			}
			evItemDone, err := s.appendEventTx(tx, model.Event{
				ThreadID: turn.ThreadID,
				TurnID:   turn.ID,
				ItemID:   userItem.ID,
				Type:     model.EventItemCompleted,
				Time:     now,
				Data:     itemData,
			})
			if err != nil {
				return nil, err
			}
			evs = append(evs, evItemStart, evItemDone)
		}
		outTurn = turn
		return evs, nil
	})
	return outTurn, events, err
}

func readTurnTx(tx *sql.Tx, turnID string) (model.Turn, error) {
	var turn model.Turn
	var startedAt, workingAt, usageJSON string
	err := tx.QueryRow(
		`SELECT id, thread_id, turn_index, status, started_at, working_at, usage_json, checkpoint_before, checkpoint_after FROM turns WHERE id=?`,
		turnID,
	).Scan(&turn.ID, &turn.ThreadID, &turn.Index, &turn.Status, &startedAt, &workingAt, &usageJSON, &turn.CheckpointBefore, &turn.CheckpointAfter)
	if err != nil {
		return turn, err
	}
	turn.StartedAt = parseTime(startedAt)
	turn.WorkingAt = parseTime(workingAt)
	_ = json.Unmarshal([]byte(usageJSON), &turn.Usage)
	return turn, nil
}

func (s *Store) markTurnWorkingTx(tx *sql.Tx, threadID string, item model.Item, now time.Time) ([]model.Event, error) {
	switch item.Kind {
	case model.ItemUserMessage, model.ItemStatusNotice, model.ItemError:
		return nil, nil
	}
	res, err := tx.Exec(`UPDATE turns SET working_at=? WHERE id=? AND thread_id=? AND working_at='' AND ended_at=''`, formatTime(now), item.TurnID, threadID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, nil
	}
	turn, err := readTurnTx(tx, item.TurnID)
	if err != nil {
		return nil, err
	}
	ev, err := s.appendEventTx(tx, model.Event{
		ThreadID: threadID,
		TurnID:   turn.ID,
		Type:     model.EventTurnStarted,
		Time:     now,
		Data:     []byte(mustJSON(turn)),
	})
	return []model.Event{ev}, err
}

func (s *Store) CompleteTurn(threadID, turnID, turnStatus string, threadStatus model.ThreadStatus, usage model.Usage) ([]model.Event, error) {
	now := time.Now().UTC()
	return s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		turn, err := readTurnTx(tx, turnID)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		if err != nil {
			return nil, err
		}
		turn.EndedAt = now
		turn.Status = turnStatus
		if usage != (model.Usage{}) {
			turn.Usage = usage
		}
		if _, err := tx.Exec(
			`UPDATE turns SET status=?, ended_at=?, usage_json=? WHERE id=?`,
			turn.Status, formatTime(now), mustJSON(turn.Usage), turnID,
		); err != nil {
			return nil, err
		}
		if err := recordUsageTurn(tx, turnID); err != nil {
			return nil, err
		}
		openEvents, err := s.closeOpenItemsTx(tx, threadID, turnID, turnStatus, now)
		if err != nil {
			return nil, err
		}
		if usage != (model.Usage{}) {
			if _, err := tx.Exec(
				`UPDATE threads SET status=?, usage_json=?, updated_at=? WHERE id=?`,
				string(threadStatus), mustJSON(usage), formatTime(now), threadID,
			); err != nil {
				return nil, err
			}
		} else {
			if _, err := tx.Exec(
				`UPDATE threads SET status=?, updated_at=? WHERE id=?`,
				string(threadStatus), formatTime(now), threadID,
			); err != nil {
				return nil, err
			}
		}
		evs := openEvents
		pendingRows, err := tx.Query(
			`SELECT id, thread_id, turn_id, item_id, kind, tool, summary, command, paths_json, options_json, auto_decision, rule_json, meta_json, created_at FROM approvals WHERE thread_id=? AND status='pending'`,
			threadID,
		)
		if err == nil {
			var pending []model.Approval
			for pendingRows.Next() {
				var a model.Approval
				var pathsJSON, optsJSON, ruleJSON, metaJSON, createdAt string
				if scanErr := pendingRows.Scan(&a.ID, &a.ThreadID, &a.TurnID, &a.ItemID, &a.Kind, &a.Tool, &a.Summary, &a.Command, &pathsJSON, &optsJSON, &a.AutoDecision, &ruleJSON, &metaJSON, &createdAt); scanErr == nil {
					applyApprovalMeta(&a, metaJSON)
					_ = json.Unmarshal([]byte(pathsJSON), &a.Paths)
					_ = json.Unmarshal([]byte(optsJSON), &a.Options)
					_ = json.Unmarshal([]byte(ruleJSON), &a.Rule)
					a.CreatedAt = parseTime(createdAt)
					a.Status = "resolved"
					a.Decision = "cancelled"
					a.ResolvedAt = now
					pending = append(pending, a)
				}
			}
			pendingRows.Close()
			for _, a := range pending {
				_, _ = tx.Exec(`UPDATE approvals SET status='resolved', decision='cancelled', resolved_at=? WHERE id=?`, formatTime(now), a.ID)
				data, _ := json.Marshal(a)
				if evApp, appErr := s.appendEventTx(tx, model.Event{
					ThreadID: a.ThreadID,
					TurnID:   a.TurnID,
					ItemID:   a.ItemID,
					Type:     model.EventApprovalResolved,
					Time:     now,
					Data:     data,
				}); appErr == nil {
					evs = append(evs, evApp)
				}
			}
		}
		turnData, _ := json.Marshal(turn)
		evTurn, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			TurnID:   turnID,
			Type:     model.EventTurnCompleted,
			Time:     now,
			Data:     turnData,
		})
		if err != nil {
			return nil, err
		}
		evs = append(evs, evTurn)

		statusData, _ := json.Marshal(model.ThreadStatusEventData{Status: threadStatus})
		evStatus, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			TurnID:   turnID,
			Type:     model.EventThreadStatus,
			Time:     now,
			Data:     statusData,
		})
		if err != nil {
			return nil, err
		}
		evs = append(evs, evStatus)
		return evs, nil
	})
}

func (s *Store) closeOpenItemsTx(tx *sql.Tx, threadID, turnID, turnStatus string, now time.Time) ([]model.Event, error) {
	rows, err := tx.Query(`SELECT id, kind, payload_json FROM items WHERE thread_id=? AND turn_id=? AND status=? AND COALESCE(json_extract(payload_json,'$.background'),0)=0 ORDER BY seq_order, rowid`, threadID, turnID, string(model.ItemInProgress))
	if err != nil {
		return nil, err
	}
	var open []model.Item
	for rows.Next() {
		var it model.Item
		var kind, payload string
		if err := rows.Scan(&it.ID, &kind, &payload); err != nil {
			rows.Close()
			return nil, err
		}
		it.TurnID = turnID
		it.Kind = model.ItemKind(kind)
		it.Payload = json.RawMessage(payload)
		open = append(open, it)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	status := model.ItemFailed
	if turnStatus == "completed" || turnStatus == "paused" {
		status = model.ItemCompleted
	}
	var evs []model.Event
	for _, it := range open {
		it.Status = status
		it.CompletedAt = now
		if _, err := tx.Exec(`UPDATE items SET status=? WHERE id=?`, string(status), it.ID); err != nil {
			return nil, err
		}
		data, _ := json.Marshal(it)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			TurnID:   turnID,
			ItemID:   it.ID,
			Type:     model.EventItemCompleted,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		evs = append(evs, ev)
	}
	return evs, nil
}

func (s *Store) StartItem(threadID string, item model.Item) (model.Event, error) {
	now := time.Now().UTC()
	if item.Status == "" {
		item.Status = model.ItemInProgress
	}
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec(
			`INSERT INTO items (id, thread_id, turn_id, seq_order, kind, status, payload_json)
			 VALUES (?, ?, ?, (SELECT COALESCE(MAX(seq_order), 0) + 1 FROM items WHERE thread_id=?), ?, ?, ?)`,
			item.ID, threadID, item.TurnID, threadID, string(item.Kind), string(item.Status), mustJSON(item.Payload),
		); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(`UPDATE threads SET updated_at=? WHERE id=?`, formatTime(now), threadID); err != nil {
			return nil, err
		}
		events, err := s.markTurnWorkingTx(tx, threadID, item, now)
		if err != nil {
			return nil, err
		}
		data, _ := json.Marshal(item)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			TurnID:   item.TurnID,
			ItemID:   item.ID,
			Type:     model.EventItemStarted,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		return append(events, ev), nil
	})
	return outEv, err
}

const MaxStreamedText = 64 * 1024

const streamTruncatedMarker = "\n[output truncated]"

type ItemDelta struct {
	TurnID string
	ItemID string
	Delta  string
}

func (s *Store) AppendItemDelta(threadID, turnID, itemID, delta string) (model.Event, error) {
	evs, err := s.AppendItemDeltas(threadID, []ItemDelta{{TurnID: turnID, ItemID: itemID, Delta: delta}})
	if err != nil {
		return model.Event{}, err
	}
	if len(evs) == 0 {
		return model.Event{}, nil
	}
	return evs[0], nil
}

func (s *Store) AppendItemDeltas(threadID string, deltas []ItemDelta) ([]model.Event, error) {
	now := time.Now().UTC()
	return s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var evs []model.Event
		for _, d := range deltas {
			if d.Delta == "" {
				continue
			}
			var kind, payloadJSON string
			err := tx.QueryRow(`SELECT kind, payload_json FROM items WHERE id=?`, d.ItemID).Scan(&kind, &payloadJSON)
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			if err != nil {
				return nil, err
			}
			var obj map[string]any
			if json.Unmarshal([]byte(payloadJSON), &obj) != nil || obj == nil {
				obj = map[string]any{}
			}
			field := "text"
			switch model.ItemKind(kind) {
			case model.ItemCommand, model.ItemMCPTool, model.ItemRead, model.ItemSearch, model.ItemWeb:
				field = "output"
			}
			existing, _ := obj[field].(string)
			delta := d.Delta
			if field == "output" {
				delta = clipStreamDelta(existing, delta)
			}
			if delta == "" {
				continue
			}
			obj[field] = existing + delta
			updated, _ := json.Marshal(obj)
			if _, err := tx.Exec(`UPDATE items SET payload_json=? WHERE id=?`, string(updated), d.ItemID); err != nil {
				return nil, err
			}
			data, _ := json.Marshal(model.ItemDeltaEventData{Delta: delta})
			ev, err := s.appendEventTx(tx, model.Event{
				ThreadID: threadID,
				TurnID:   d.TurnID,
				ItemID:   d.ItemID,
				Type:     model.EventItemDelta,
				Time:     now,
				Data:     data,
			})
			if err != nil {
				return nil, err
			}
			evs = append(evs, ev)
		}
		return evs, nil
	})
}

func clipStreamDelta(existing, delta string) string {
	if len(existing) > MaxStreamedText && strings.HasSuffix(existing, streamTruncatedMarker) {
		return ""
	}
	room := MaxStreamedText - len(existing)
	if room >= len(delta) {
		return delta
	}
	if room < 0 {
		room = 0
	}
	cut := delta[:room]
	for len(cut) > 0 && !utf8.ValidString(cut) {
		cut = cut[:len(cut)-1]
	}
	return cut + streamTruncatedMarker
}

func (s *Store) UpdateItem(threadID string, item model.Item) (model.Event, error) {
	now := time.Now().UTC()
	if item.Status == "" {
		item.Status = model.ItemInProgress
	}
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		res, err := tx.Exec(`UPDATE items SET status=?, payload_json=? WHERE id=? AND thread_id=?`, string(item.Status), mustJSON(item.Payload), item.ID, threadID)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil, ErrNotFound
		}
		data, _ := json.Marshal(item)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			TurnID:   item.TurnID,
			ItemID:   item.ID,
			Type:     model.EventItemUpdated,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		return []model.Event{ev}, nil
	})
	return outEv, err
}

func (s *Store) CompleteItem(threadID string, item model.Item) (model.Event, error) {
	now := time.Now().UTC()
	if item.Status == "" {
		item.Status = model.ItemCompleted
	}
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		res, err := tx.Exec(
			`UPDATE items SET status=?, payload_json=?, kind=? WHERE id=?`,
			string(item.Status), mustJSON(item.Payload), string(item.Kind), item.ID,
		)
		if err != nil {
			return nil, err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			if _, err := tx.Exec(
				`INSERT INTO items (id, thread_id, turn_id, seq_order, kind, status, payload_json)
				 VALUES (?, ?, ?, (SELECT COALESCE(MAX(seq_order), 0) + 1 FROM items WHERE thread_id=?), ?, ?, ?)`,
				item.ID, threadID, item.TurnID, threadID, string(item.Kind), string(item.Status), mustJSON(item.Payload),
			); err != nil {
				return nil, err
			}
		}
		if _, err := tx.Exec(`UPDATE threads SET updated_at=? WHERE id=?`, formatTime(now), threadID); err != nil {
			return nil, err
		}
		events, err := s.markTurnWorkingTx(tx, threadID, item, now)
		if err != nil {
			return nil, err
		}
		data, _ := json.Marshal(item)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			TurnID:   item.TurnID,
			ItemID:   item.ID,
			Type:     model.EventItemCompleted,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		return append(events, ev), nil
	})
	return outEv, err
}

func (s *Store) RecordCompletedItem(threadID string, item model.Item) ([]model.Event, error) {
	return s.withTx(func(tx *sql.Tx) ([]model.Event, error) { return s.recordChatItemTx(tx, threadID, item) })
}

func (s *Store) recordChatItemTx(tx *sql.Tx, threadID string, item model.Item) ([]model.Event, error) {
	now := time.Now().UTC()
	if item.Status == "" {
		item.Status = model.ItemCompleted
	}
	if _, err := tx.Exec(
		`INSERT INTO items (id, thread_id, turn_id, seq_order, kind, status, payload_json)
			 VALUES (?, ?, ?, (SELECT COALESCE(MAX(seq_order), 0) + 1 FROM items WHERE thread_id=?), ?, ?, ?)`,
		item.ID, threadID, item.TurnID, threadID, string(item.Kind), string(item.Status), mustJSON(item.Payload),
	); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`UPDATE threads SET updated_at=? WHERE id=?`, formatTime(now), threadID); err != nil {
		return nil, err
	}
	data, _ := json.Marshal(item)
	evStart, err := s.appendEventTx(tx, model.Event{
		ThreadID: threadID,
		TurnID:   item.TurnID,
		ItemID:   item.ID,
		Type:     model.EventItemStarted,
		Time:     now,
		Data:     data,
	})
	if err != nil {
		return nil, err
	}
	evDone, err := s.appendEventTx(tx, model.Event{
		ThreadID: threadID,
		TurnID:   item.TurnID,
		ItemID:   item.ID,
		Type:     model.EventItemCompleted,
		Time:     now,
		Data:     data,
	})
	if err != nil {
		return nil, err
	}
	return []model.Event{evStart, evDone}, nil
}

func (s *Store) RequestApproval(a model.Approval) (model.Event, error) {
	now := time.Now().UTC()
	if a.CreatedAt.IsZero() {
		a.CreatedAt = now
	}
	if a.Status == "" {
		a.Status = "pending"
	}
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		added, err := tx.Exec(
			`INSERT INTO approvals (id, thread_id, turn_id, item_id, kind, tool, summary, command, paths_json, options_json, status, decision, auto_decision, rule_json, meta_json, created_at, resolved_at)
			 SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ''
			 WHERE ?='' OR EXISTS (SELECT 1 FROM turns WHERE id=? AND thread_id=? AND status='running')`,
			a.ID, a.ThreadID, a.TurnID, a.ItemID, a.Kind, a.Tool, a.Summary, a.Command,
			mustJSON(a.Paths), mustJSON(a.Options), a.Status, a.AutoDecision, mustJSON(a.Rule), encodeApprovalMeta(a), formatTime(a.CreatedAt),
			a.TurnID, a.TurnID, a.ThreadID,
		)
		if err != nil {
			return nil, err
		}
		if n, err := added.RowsAffected(); err != nil {
			return nil, err
		} else if n == 0 {
			return nil, errors.New("Approval turn is no longer active")
		}
		if !a.IsAsyncQuestion() {
			if _, err := tx.Exec(`UPDATE threads SET status=?, updated_at=? WHERE id=?`, string(model.ThreadWaitingApproval), formatTime(now), a.ThreadID); err != nil {
				return nil, err
			}
		}
		data, _ := json.Marshal(a)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: a.ThreadID,
			TurnID:   a.TurnID,
			ItemID:   a.ItemID,
			Type:     model.EventApprovalRequested,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		if a.IsAsyncQuestion() {
			return []model.Event{ev}, nil
		}
		statusData, _ := json.Marshal(model.ThreadStatusEventData{Status: model.ThreadWaitingApproval})
		evStatus, err := s.appendEventTx(tx, model.Event{
			ThreadID: a.ThreadID,
			TurnID:   a.TurnID,
			Type:     model.EventThreadStatus,
			Time:     now,
			Data:     statusData,
		})
		if err != nil {
			return nil, err
		}
		return []model.Event{ev, evStatus}, nil
	})
	return outEv, err
}

func (s *Store) FindApprovalByID(id string) (model.Thread, model.Approval, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return model.Thread{}, model.Approval{}, err
	}
	defer tx.Rollback()
	var a model.Approval
	var pathsJSON, optsJSON, ruleJSON, metaJSON, createdAt, resolvedAt string
	err = tx.QueryRow(
		`SELECT id, thread_id, turn_id, item_id, kind, tool, summary, command, paths_json, options_json, status, decision, auto_decision, rule_json, meta_json, created_at, resolved_at FROM approvals WHERE id=?`,
		id,
	).Scan(&a.ID, &a.ThreadID, &a.TurnID, &a.ItemID, &a.Kind, &a.Tool, &a.Summary, &a.Command, &pathsJSON, &optsJSON, &a.Status, &a.Decision, &a.AutoDecision, &ruleJSON, &metaJSON, &createdAt, &resolvedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return model.Thread{}, model.Approval{}, ErrNotFound
	}
	if err != nil {
		return model.Thread{}, model.Approval{}, err
	}
	_ = json.Unmarshal([]byte(pathsJSON), &a.Paths)
	_ = json.Unmarshal([]byte(optsJSON), &a.Options)
	_ = json.Unmarshal([]byte(ruleJSON), &a.Rule)
	applyApprovalMeta(&a, metaJSON)
	a.CreatedAt = parseTime(createdAt)
	a.ResolvedAt = parseTime(resolvedAt)
	thread, err := loadThreadTx(tx, a.ThreadID)
	if err != nil {
		return model.Thread{}, model.Approval{}, err
	}
	return thread, a, nil
}

func (s *Store) ResolveApproval(id, decision string) (model.Approval, model.Event, error) {
	return s.ResolveApprovalWithDetails(id, decision, "", nil, "")
}

func (s *Store) ResolveApprovalWithDetails(id, decision, feedback string, answers []model.QuestionAnswer, resolvedBy string) (model.Approval, model.Event, error) {
	now := time.Now().UTC()
	var resolved model.Approval
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var a model.Approval
		var pathsJSON, optsJSON, ruleJSON, metaJSON, createdAt string
		err := tx.QueryRow(
			`SELECT id, thread_id, turn_id, item_id, kind, tool, summary, command, paths_json, options_json, status, auto_decision, rule_json, meta_json, created_at FROM approvals WHERE id=?`,
			id,
		).Scan(&a.ID, &a.ThreadID, &a.TurnID, &a.ItemID, &a.Kind, &a.Tool, &a.Summary, &a.Command, &pathsJSON, &optsJSON, &a.Status, &a.AutoDecision, &ruleJSON, &metaJSON, &createdAt)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		if err != nil {
			return nil, err
		}
		if a.Status != "pending" {
			return nil, ErrAlreadyResolved
		}
		_ = json.Unmarshal([]byte(pathsJSON), &a.Paths)
		_ = json.Unmarshal([]byte(optsJSON), &a.Options)
		_ = json.Unmarshal([]byte(ruleJSON), &a.Rule)
		applyApprovalMeta(&a, metaJSON)
		a.CreatedAt = parseTime(createdAt)
		if decision != "cancelled" && (strings.HasPrefix(decision, "answer:") && a.Kind != "question" || a.Kind == "question" && decision != "deny" && !strings.HasPrefix(decision, "answer:")) {
			return nil, errors.New("Invalid answer for this request")
		}
		a.Status = "resolved"
		a.Decision = decision
		if feedback != "" {
			a.Feedback = feedback
		}
		if len(answers) > 0 {
			a.Answers = answers
		}
		if resolvedBy != "" {
			a.ResolvedBy = resolvedBy
		}
		a.ResolvedAt = now
		if result, err := tx.Exec(`UPDATE approvals SET status=?, decision=?, meta_json=?, resolved_at=? WHERE id=? AND status='pending'`, a.Status, a.Decision, encodeApprovalMeta(a), formatTime(now), id); err != nil {
			return nil, err
		} else if count, _ := result.RowsAffected(); count != 1 {
			return nil, ErrAlreadyResolved
		}
		data, _ := json.Marshal(a)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: a.ThreadID,
			TurnID:   a.TurnID,
			ItemID:   a.ItemID,
			Type:     model.EventApprovalResolved,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		evs := []model.Event{ev}
		var remaining int
		_ = tx.QueryRow(`SELECT COUNT(*) FROM approvals WHERE thread_id=? AND status='pending' AND NOT (kind='question' AND tool=?)`, a.ThreadID, model.AsyncQuestionTool).Scan(&remaining)
		if remaining == 0 {
			var curStatus string
			if tx.QueryRow(`SELECT status FROM threads WHERE id=?`, a.ThreadID).Scan(&curStatus) == nil && curStatus == string(model.ThreadWaitingApproval) {
				if _, err := tx.Exec(`UPDATE threads SET status=?, updated_at=? WHERE id=?`, string(model.ThreadRunning), formatTime(now), a.ThreadID); err != nil {
					return nil, err
				}
				statusData, _ := json.Marshal(model.ThreadStatusEventData{Status: model.ThreadRunning})
				evStatus, err := s.appendEventTx(tx, model.Event{
					ThreadID: a.ThreadID,
					TurnID:   a.TurnID,
					Type:     model.EventThreadStatus,
					Time:     now,
					Data:     statusData,
				})
				if err != nil {
					return nil, err
				}
				evs = append(evs, evStatus)
			}
		}
		resolved = a
		outEv = ev
		return evs, nil
	})
	return resolved, outEv, err
}

func (s *Store) SetApprovalRule(id string, rule model.PermissionRule) error {
	ruleJSON := mustJSON(&rule)
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		result, err := tx.Exec(`UPDATE approvals SET rule_json=? WHERE id=? AND status='pending'`, ruleJSON, id)
		if err != nil {
			return nil, err
		}
		if count, _ := result.RowsAffected(); count == 0 {
			var status string
			if err := tx.QueryRow(`SELECT status FROM approvals WHERE id=?`, id).Scan(&status); errors.Is(err, sql.ErrNoRows) {
				return nil, ErrNotFound
			} else if err != nil {
				return nil, err
			}
			return nil, ErrAlreadyResolved
		}
		return nil, nil
	})
	return err
}

type queueMeta struct {
	Provider          string             `json:"provider,omitempty"`
	Model             *string            `json:"model,omitempty"`
	Attachments       []model.Attachment `json:"attachments,omitempty"`
	Settings          model.TurnSettings `json:"settings,omitempty"`
	State             string             `json:"state,omitempty"`
	ReturnError       string             `json:"returnError,omitempty"`
	FromOrchestration bool               `json:"fromOrchestration,omitempty"`
	FromSender        string             `json:"fromSender,omitempty"`
	Order             string             `json:"order,omitempty"`
}

func (s *Store) EnqueueMessage(m model.QueuedMessage) (model.Event, error) {
	now := time.Now().UTC()
	if m.CreatedAt.IsZero() {
		m.CreatedAt = now
	}
	if m.State == "" {
		m.State = "waiting"
	}
	meta := queueMeta{
		Provider:          m.Provider,
		Model:             m.Model,
		Attachments:       m.Attachments,
		Settings:          m.Settings,
		State:             m.State,
		ReturnError:       m.ReturnError,
		FromOrchestration: m.FromOrchestration,
		FromSender:        m.FromSender,
		Order:             m.Order,
	}
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec(
			`INSERT INTO queue (id, thread_id, prompt, meta_json, created_at) VALUES (?, ?, ?, ?, ?)`,
			m.ID, m.ThreadID, m.Prompt, mustJSON(meta), formatTime(m.CreatedAt),
		); err != nil {
			return nil, err
		}
		list, err := loadQueueTx(tx, m.ThreadID)
		if err != nil {
			return nil, err
		}
		touched, err := s.touchWorkspaceTx(tx, m.ThreadID)
		if err != nil {
			return nil, err
		}
		data, _ := json.Marshal(list)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: m.ThreadID,
			Type:     model.EventQueueUpdated,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		return append(touched, ev), nil
	})
	return outEv, err
}

func (s *Store) PopNextQueuedMessage(threadID string) (model.QueuedMessage, bool, model.Event, error) {
	now := time.Now().UTC()
	var popped model.QueuedMessage
	var found bool
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		list, err := loadQueueTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		if len(list) == 0 {
			return nil, nil
		}
		popped = list[0]
		found = true
		if _, err := tx.Exec(`DELETE FROM queue WHERE id=?`, popped.ID); err != nil {
			return nil, err
		}
		remaining := list[1:]
		if remaining == nil {
			remaining = []model.QueuedMessage{}
		}
		data, _ := json.Marshal(remaining)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			Type:     model.EventQueueUpdated,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		return []model.Event{ev}, nil
	})
	return popped, found, outEv, err
}

func (s *Store) RemoveQueuedMessage(id string) (string, model.Event, error) {
	now := time.Now().UTC()
	var threadID string
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var state string
		err := tx.QueryRow(`SELECT thread_id,COALESCE(json_extract(meta_json,'$.state'),'') FROM queue WHERE id=?`, id).Scan(&threadID, &state)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		if err != nil {
			return nil, err
		}
		if state == model.QueueSending {
			return nil, ErrQueueSending
		}
		if _, err := tx.Exec(`DELETE FROM queue WHERE id=?`, id); err != nil {
			return nil, err
		}
		list, err := loadQueueTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		data, _ := json.Marshal(list)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			Type:     model.EventQueueUpdated,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		return []model.Event{ev}, nil
	})
	return threadID, outEv, err
}

func (s *Store) SaveCheckpoint(c model.Checkpoint) (model.Event, error) {
	now := time.Now().UTC()
	if c.CreatedAt.IsZero() {
		c.CreatedAt = now
	}
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec(
			`INSERT INTO checkpoints (id, thread_id, turn_id, phase, ref, commit_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			c.ID, c.ThreadID, c.TurnID, c.Phase, c.Ref, c.Commit, formatTime(c.CreatedAt),
		); err != nil {
			return nil, err
		}
		if c.TurnID != "" {
			col := "checkpoint_before"
			if c.Phase == "after" {
				col = "checkpoint_after"
			}
			if _, err := tx.Exec(`UPDATE turns SET `+col+`=? WHERE id=?`, c.Ref, c.TurnID); err != nil {
				return nil, err
			}
		}
		data, _ := json.Marshal(c)
		if _, err := tx.Exec(`INSERT INTO checkpoint_details (id,payload) VALUES (?,?)`, c.ID, string(data)); err != nil {
			return nil, err
		}
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: c.ThreadID,
			TurnID:   c.TurnID,
			Type:     model.EventCheckpointCreated,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		events := []model.Event{ev}
		if c.Phase == "after" {
			update, err := s.threadUpdateTx(tx, c.ThreadID, "")
			if err != nil {
				return nil, err
			}
			events = append(events, update)
		}
		return events, nil
	})
	return outEv, err
}

func (s *Store) PruneCheckpoints(olderThan time.Time) ([]model.Checkpoint, error) {
	var removed []model.Checkpoint
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		rows, err := tx.Query(
			`SELECT id, thread_id, turn_id, phase, ref, commit_hash, created_at FROM checkpoints WHERE created_at < ? AND ref!=''`,
			formatTime(olderThan),
		)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var checkpoint model.Checkpoint
			var createdAt string
			if err := rows.Scan(&checkpoint.ID, &checkpoint.ThreadID, &checkpoint.TurnID, &checkpoint.Phase, &checkpoint.Ref, &checkpoint.Commit, &createdAt); err != nil {
				rows.Close()
				return nil, err
			}
			checkpoint.CreatedAt = parseTime(createdAt)
			removed = append(removed, checkpoint)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
		for _, checkpoint := range removed {
			column := "checkpoint_before"
			if checkpoint.Phase == "after" {
				column = "checkpoint_after"
			}
			if _, err := tx.Exec(`UPDATE turns SET `+column+`='' WHERE id=? AND `+column+`=?`, checkpoint.TurnID, checkpoint.Ref); err != nil {
				return nil, err
			}
		}
		if _, err := tx.Exec(`UPDATE checkpoints SET ref='', commit_hash='' WHERE created_at < ? AND ref!=''`, formatTime(olderThan)); err != nil {
			return nil, err
		}
		return nil, nil
	})
	return removed, err
}

func (s *Store) threadUpdateTx(tx *sql.Tx, id, revertedFrom string) (model.Event, error) {
	t, err := loadThreadTx(tx, id)
	if err != nil {
		return model.Event{}, err
	}
	data, err := json.Marshal(t)
	if err != nil {
		return model.Event{}, err
	}
	return s.appendEventTx(tx, model.Event{ThreadID: id, TurnID: revertedFrom, Type: model.EventThreadUpdated, Time: time.Now().UTC(), Data: data})
}

func (s *Store) MarkTurnsReverted(threadID, turnID string) (model.Event, error) {
	return s.RewindChat(threadID, turnID, nil)
}

func (s *Store) RewindChat(threadID, turnID string, remote *string) (model.Event, error) {
	var out model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var targetIndex int
		if err := tx.QueryRow(`SELECT turn_index FROM turns WHERE id=? AND thread_id=?`, turnID, threadID).Scan(&targetIndex); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, ErrNotFound
			}
			return nil, err
		}
		if remote != nil {
			if _, err := tx.Exec("UPDATE threads SET remote_id=? WHERE id=?", *remote, threadID); err != nil {
				return nil, err
			}
		}
		if _, err := tx.Exec(`UPDATE turns SET status='reverted' WHERE thread_id=? AND turn_index>=?`, threadID, targetIndex); err != nil {
			return nil, err
		}
		now := time.Now().UTC()
		if _, err := tx.Exec(`UPDATE threads SET status=?, updated_at=? WHERE id=?`, string(model.ThreadIdle), formatTime(now), threadID); err != nil {
			return nil, err
		}
		event, err := s.threadUpdateTx(tx, threadID, turnID)
		if err != nil {
			return nil, err
		}
		out = event
		return []model.Event{event}, nil
	})
	return out, err
}

func (s *Store) UpdateUsage(threadID, turnID string, usage model.Usage) (model.Event, error) {
	now := time.Now().UTC()
	var outEv model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec(`UPDATE threads SET usage_json=?, updated_at=? WHERE id=?`, mustJSON(usage), formatTime(now), threadID); err != nil {
			return nil, err
		}
		if turnID != "" {
			if _, err := tx.Exec(`UPDATE turns SET usage_json=? WHERE id=?`, mustJSON(usage), turnID); err != nil {
				return nil, err
			}
		}
		data, _ := json.Marshal(usage)
		ev, err := s.appendEventTx(tx, model.Event{
			ThreadID: threadID,
			TurnID:   turnID,
			Type:     model.EventUsageUpdated,
			Time:     now,
			Data:     data,
		})
		if err != nil {
			return nil, err
		}
		outEv = ev
		return []model.Event{ev}, nil
	})
	return outEv, err
}

func (s *Store) RecoverRunningThreads() ([]model.Event, error) {
	now := time.Now().UTC()
	return s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		rows, err := tx.Query(`SELECT id FROM threads WHERE status IN ('running', 'starting', 'waiting_approval')`)
		if err != nil {
			return nil, err
		}
		var ids []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return nil, err
			}
			ids = append(ids, id)
		}
		rows.Close()
		if _, err := tx.Exec(`UPDATE items SET status='failed' WHERE status='in_progress'`); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(`UPDATE queue SET meta_json=json_set(meta_json,'$.state',?,'$.returnError',?) WHERE json_extract(meta_json,'$.state')=?`, model.QueueReturned, model.UnconfirmedDelivery, model.QueueSending); err != nil {
			return nil, err
		}
		var evs []model.Event
		for _, id := range ids {
			if _, err := tx.Exec(`UPDATE threads SET status=?, updated_at=? WHERE id=?`, string(model.ThreadStopped), formatTime(now), id); err != nil {
				return nil, err
			}
			if _, err := tx.Exec(`UPDATE turns SET status='stopped', ended_at=? WHERE thread_id=? AND status='running'`, formatTime(now), id); err != nil {
				return nil, err
			}
			if _, err := tx.Exec(`UPDATE items SET status='failed' WHERE thread_id=? AND status='in_progress'`, id); err != nil {
				return nil, err
			}
			if _, err := tx.Exec(`UPDATE approvals SET status='resolved', decision='cancelled', resolved_at=? WHERE thread_id=? AND status='pending'`, formatTime(now), id); err != nil {
				return nil, err
			}
			var queued int
			_ = tx.QueryRow(`SELECT COUNT(*) FROM queue WHERE thread_id=?`, id).Scan(&queued)
			if queued > 0 {
				if t, loadErr := loadThreadTx(tx, id); loadErr == nil {
					t.QueuePaused = true
					t.QueuePauseReason = "restarted"
					_, _ = tx.Exec(`UPDATE threads SET meta_json=? WHERE id=?`, encodeThreadMeta(t), id)
				}
			}
			data, _ := json.Marshal(model.ThreadStatusEventData{Status: model.ThreadStopped})
			ev, err := s.appendEventTx(tx, model.Event{
				ThreadID: id,
				Type:     model.EventThreadStatus,
				Time:     now,
				Data:     data,
			})
			if err != nil {
				return nil, err
			}
			evs = append(evs, ev)
		}
		return s.recoverApprovalActivity(tx, evs)
	})
}

func (s *Store) CurrentChatAccount(threadID, agentID, kind, active string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var account string
	err := s.db.QueryRow(`SELECT COALESCE(b.account_id, CASE WHEN t.remote_id='' THEN ? ELSE '' END)
		FROM threads t LEFT JOIN chat_account_bindings b ON b.thread_id=t.id AND b.provider=?
		WHERE t.id=? AND t.provider=?`, active, kind, threadID, agentID).Scan(&account)
	return account, err
}

func (s *Store) ChatAccount(threadID, provider, initial string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var account string
	err := s.db.QueryRow(`INSERT INTO chat_account_bindings(thread_id,provider,account_id) VALUES(?,?,?)
 ON CONFLICT(thread_id,provider) DO UPDATE SET account_id=chat_account_bindings.account_id RETURNING account_id`, threadID, provider, initial).Scan(&account)
	return account, err
}

func (s *Store) GetSetting(key string) (string, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var val string
	err := s.db.QueryRow(`SELECT value FROM settings WHERE key=?`, key).Scan(&val)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return val, true, nil
}

func (s *Store) SetSetting(key, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(
		`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
		key, value, formatTime(time.Now().UTC()),
	)
	return err
}

func loadQueueTx(tx *sql.Tx, threadID string) ([]model.QueuedMessage, error) {
	rows, err := tx.Query(`SELECT id, thread_id, prompt, meta_json, created_at FROM queue WHERE thread_id=? ORDER BY coalesce(json_extract(meta_json,'$.order'),created_at || id), rowid`, threadID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.QueuedMessage{}
	for rows.Next() {
		var m model.QueuedMessage
		var metaJSON, createdAt string
		if err := rows.Scan(&m.ID, &m.ThreadID, &m.Prompt, &metaJSON, &createdAt); err != nil {
			return nil, err
		}
		var meta queueMeta
		if metaJSON != "" {
			_ = json.Unmarshal([]byte(metaJSON), &meta)
		}
		m.Provider = meta.Provider
		m.Model = meta.Model
		m.Attachments = meta.Attachments
		m.Settings = meta.Settings
		m.State = meta.State
		if m.State == "" {
			m.State = "waiting"
		}
		m.ReturnError = meta.ReturnError
		m.FromOrchestration = meta.FromOrchestration
		m.FromSender = meta.FromSender
		m.Order = meta.Order
		m.CreatedAt = parseTime(createdAt)
		list = append(list, m)
	}
	return list, rows.Err()
}

func (s *Store) ThreadIDs() (map[string]bool, error) {
	rows, err := s.db.Query("SELECT id FROM threads")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	active := make(map[string]bool)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		active[id] = true
	}
	return active, rows.Err()
}

func (s *Store) ListThreads(repo string, includeArchived bool) (model.ThreadListResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return model.ThreadListResponse{}, err
	}
	defer tx.Rollback()
	var seq uint64
	_ = tx.QueryRow(`SELECT COALESCE(MAX(seq), 0) FROM events`).Scan(&seq)

	query := `SELECT ` + threadReadColumns + ` FROM threads WHERE NOT EXISTS(SELECT 1 FROM workspaces w JOIN projects p ON p.id=w.project_id WHERE w.id=threads.workspace_id AND (p.hidden_at IS NOT NULL OR json_extract(w.data,'$.hiddenAt') IS NOT NULL))`
	var args []any
	if repo != "" {
		query += ` AND repo = ?`
		args = append(args, repo)
	}
	if !includeArchived {
		query += ` AND (archived = 0 OR outcome != '')`
	}
	query += ` ORDER BY updated_at DESC`

	rows, err := tx.Query(query, args...)
	if err != nil {
		return model.ThreadListResponse{}, err
	}
	defer rows.Close()
	threads := []model.Thread{}
	for rows.Next() {
		t, err := scanThreadRow(rows)
		if err != nil {
			return model.ThreadListResponse{}, err
		}
		threads = append(threads, t)
	}
	return model.ThreadListResponse{Threads: threads, Seq: seq}, rows.Err()
}

func (s *Store) GetThread(id string) (model.ThreadSnapshot, error) { return s.ReadChat(id, false) }

type chatReadMode int

const (
	chatReadFull chatReadMode = iota
	chatReadPreview
	chatReadState
)

func (s *Store) GetThreadState(id string) (model.ThreadSnapshot, error) {
	return s.readChat(id, chatReadState, ChatCursor{})
}

func (s *Store) ReadChat(id string, preview bool) (model.ThreadSnapshot, error) {
	if preview {
		return s.readChat(id, chatReadPreview, ChatCursor{})
	}
	return s.readChat(id, chatReadFull, ChatCursor{})
}

func (s *Store) RecentItems(threadID string, limit int) ([]model.Item, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT id,turn_id,kind,status,payload_json,0 FROM (SELECT rowid AS r,seq_order,id,turn_id,kind,status,payload_json FROM items WHERE thread_id=? ORDER BY seq_order DESC,rowid DESC LIMIT ?) ORDER BY seq_order,r`, threadID, limit)
	if err != nil {
		return nil, err
	}
	return readChatItems(rows)
}

func (s *Store) GetItem(threadID, itemID string) (model.Item, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT id,turn_id,kind,status,payload_json,0 FROM items WHERE thread_id=? AND id=?`, threadID, itemID)
	if err != nil {
		return model.Item{}, err
	}
	items, err := readChatItems(rows)
	if err != nil {
		return model.Item{}, err
	}
	if len(items) == 0 {
		return model.Item{}, ErrNotFound
	}
	return items[0], nil
}

func (s *Store) readChat(id string, mode chatReadMode, cursor ChatCursor) (model.ThreadSnapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return model.ThreadSnapshot{}, err
	}
	defer tx.Rollback()

	t, err := loadThreadTx(tx, id)
	if err != nil {
		return model.ThreadSnapshot{}, err
	}
	var seq uint64
	_ = tx.QueryRow(`SELECT COALESCE(MAX(seq), 0) FROM events`).Scan(&seq)

	var items []model.Item
	var historyBefore, historyAfter string
	turnFilter := ""
	turnArgs := []any{id}
	if mode == chatReadPreview {
		items, historyBefore, historyAfter, err = chatWindow(tx, id, cursor)
		if err != nil {
			return model.ThreadSnapshot{}, err
		}
		if len(items) > 0 && (historyBefore != "" || cursor.Before != "") {
			turnFilter = " AND turn_index >= (SELECT turn_index FROM turns WHERE id=?)"
			turnArgs = append(turnArgs, items[0].TurnID)
			if cursor.Before != "" {
				turnFilter += " AND turn_index <= (SELECT turn_index FROM turns WHERE id=?)"
				turnArgs = append(turnArgs, items[len(items)-1].TurnID)
			}
		}
	} else if mode == chatReadFull {
		rows, err := tx.Query("SELECT id,turn_id,kind,status,payload_json,0 FROM items WHERE thread_id=? ORDER BY seq_order,rowid", id)
		if err != nil {
			return model.ThreadSnapshot{}, err
		}
		items, err = readChatItems(rows)
		if err != nil {
			return model.ThreadSnapshot{}, err
		}
	} else {
		items = []model.Item{}
	}
	turns := []model.Turn{}
	turnRows, err := tx.Query(
		`SELECT id, thread_id, turn_index, status, started_at, working_at, ended_at, usage_json, checkpoint_before, checkpoint_after
         FROM turns WHERE thread_id=?`+turnFilter+` ORDER BY turn_index ASC`, turnArgs...,
	)
	if err != nil {
		return model.ThreadSnapshot{}, err
	}
	for turnRows.Next() {
		var tr model.Turn
		var startedAt, workingAt, endedAt, usageJSON string
		if err := turnRows.Scan(&tr.ID, &tr.ThreadID, &tr.Index, &tr.Status, &startedAt, &workingAt, &endedAt, &usageJSON, &tr.CheckpointBefore, &tr.CheckpointAfter); err != nil {
			turnRows.Close()
			return model.ThreadSnapshot{}, err
		}
		tr.StartedAt = parseTime(startedAt)
		tr.WorkingAt = parseTime(workingAt)
		tr.EndedAt = parseTime(endedAt)
		_ = json.Unmarshal([]byte(usageJSON), &tr.Usage)
		turns = append(turns, tr)
	}
	turnRows.Close()

	related := ""
	relatedArgs := []any{id}
	if turnFilter != "" {
		related = "turn_id IN (SELECT id FROM turns WHERE thread_id=?" + turnFilter + ")"
		relatedArgs = append(relatedArgs, turnArgs...)
	}
	appFilter := ""
	if related != "" {
		appFilter = " AND (status='pending' OR " + related + ")"
	}
	approvals := []model.Approval{}
	appRows, err := tx.Query(
		`SELECT id, thread_id, turn_id, item_id, kind, tool, summary, command, paths_json, options_json, status, decision, auto_decision, rule_json, meta_json, created_at, resolved_at
		 FROM approvals WHERE thread_id=?`+appFilter+` ORDER BY created_at ASC`, relatedArgs...,
	)
	if err != nil {
		return model.ThreadSnapshot{}, err
	}
	for appRows.Next() {
		var a model.Approval
		var pathsJSON, optsJSON, ruleJSON, metaJSON, createdAt, resolvedAt string
		if err := appRows.Scan(&a.ID, &a.ThreadID, &a.TurnID, &a.ItemID, &a.Kind, &a.Tool, &a.Summary, &a.Command, &pathsJSON, &optsJSON, &a.Status, &a.Decision, &a.AutoDecision, &ruleJSON, &metaJSON, &createdAt, &resolvedAt); err != nil {
			appRows.Close()
			return model.ThreadSnapshot{}, err
		}
		_ = json.Unmarshal([]byte(pathsJSON), &a.Paths)
		_ = json.Unmarshal([]byte(optsJSON), &a.Options)
		_ = json.Unmarshal([]byte(ruleJSON), &a.Rule)
		applyApprovalMeta(&a, metaJSON)
		a.CreatedAt = parseTime(createdAt)
		a.ResolvedAt = parseTime(resolvedAt)
		approvals = append(approvals, a)
	}
	appRows.Close()

	queue, err := loadQueueTx(tx, id)
	if err != nil {
		return model.ThreadSnapshot{}, err
	}

	checkpoints := []model.Checkpoint{}
	if mode == chatReadState {
		return model.ThreadSnapshot{Thread: t, Turns: turns, Items: items, Approvals: approvals, Queue: queue, Checkpoints: checkpoints, Seq: seq}, nil
	}
	if related != "" {
		related = " AND " + related
	}
	cpRows, err := tx.Query(
		`SELECT c.id, thread_id, turn_id, phase, ref, commit_hash, created_at, COALESCE(d.payload,'{}') FROM checkpoints c LEFT JOIN checkpoint_details d ON c.id=d.id WHERE thread_id=?`+related+` ORDER BY created_at ASC`, relatedArgs...,
	)
	if err != nil {
		return model.ThreadSnapshot{}, err
	}
	for cpRows.Next() {
		var c model.Checkpoint
		var createdAt string
		var payload string
		if err := cpRows.Scan(&c.ID, &c.ThreadID, &c.TurnID, &c.Phase, &c.Ref, &c.Commit, &createdAt, &payload); err != nil {
			cpRows.Close()
			return model.ThreadSnapshot{}, err
		}
		c.CreatedAt = parseTime(createdAt)
		ref, commit := c.Ref, c.Commit
		if err := json.Unmarshal([]byte(payload), &c); err != nil {
			cpRows.Close()
			return model.ThreadSnapshot{}, err
		}
		c.Ref, c.Commit = ref, commit
		checkpoints = append(checkpoints, c)
	}
	cpRows.Close()

	return model.ThreadSnapshot{
		HistoryBefore: historyBefore,
		HistoryAfter:  historyAfter,
		Thread:        t,
		Turns:         turns,
		Items:         items,
		Approvals:     approvals,
		Queue:         queue,
		Checkpoints:   checkpoints,
		Seq:           seq,
	}, nil
}

func (s *Store) Replay(since uint64, threadID string, limit int) ([]model.Event, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return replay(s.db, since, threadID, limit)
}

func replay(db catalogReader, since uint64, threadID string, limit int) ([]model.Event, error) {
	if limit <= 0 {
		limit = 2000
	}
	query := `SELECT seq, thread_id, turn_id, item_id, type, time, data_json FROM events WHERE seq > ?`
	args := []any{since}
	if threadID != "" {
		query += ` AND thread_id = ?`
		args = append(args, threadID)
	}
	query += ` ORDER BY seq ASC LIMIT ?`
	args = append(args, limit)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	events := []model.Event{}
	for rows.Next() {
		var ev model.Event
		var evType, evTime, dataJSON string
		if err := rows.Scan(&ev.Seq, &ev.ThreadID, &ev.TurnID, &ev.ItemID, &evType, &evTime, &dataJSON); err != nil {
			return nil, err
		}
		ev.Type = model.EventType(evType)
		ev.Time = parseTime(evTime)
		ev.Data = json.RawMessage(dataJSON)
		events = append(events, ev)
	}
	return events, rows.Err()
}

func (s *Store) LatestSeq() (uint64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var seq uint64
	err := s.db.QueryRow(`SELECT COALESCE(MAX(seq), 0) FROM events`).Scan(&seq)
	return seq, err
}

func (s *Store) SaveProviderTurn(localTurn, remoteThread, remoteTurn string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO provider_turns(local_turn,remote_thread,remote_turn) VALUES(?,?,?) ON CONFLICT(local_turn,remote_thread) DO UPDATE SET remote_turn=excluded.remote_turn WHERE remote_thread='claude-transcript' OR remote_thread LIKE '%#last'`, localTurn, remoteThread, remoteTurn)
	return err
}

func (s *Store) ProviderTurn(localTurn, remoteThread string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var id string
	err := s.db.QueryRow(`SELECT remote_turn FROM provider_turns WHERE local_turn=? AND remote_thread=?`, localTurn, remoteThread).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errors.New("This turn has no saved identifier in the current provider conversation")
	}
	return id, err
}

func (s *Store) SetAppSettings(key, value string) error {
	return s.SaveSpaceSettings(key, value, SpaceCleanup{})
}

func (s *Store) setAppSettingsTx(tx *sql.Tx, key, value string) ([]model.Event, error) {
	if _, err := tx.Exec("INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at", key, value, formatTime(time.Now().UTC())); err != nil {
		return nil, err
	}
	event, err := s.catalogEvent(tx, model.EventSettingsUpdated, map[string]string{"key": key})
	return []model.Event{event}, err
}

func (s *Store) HasWorkingChat() bool {
	var result bool
	_ = s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM threads WHERE status IN (?,?))", model.ThreadStarting, model.ThreadRunning).Scan(&result)
	return result
}
