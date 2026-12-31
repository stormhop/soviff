package store

import (
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"modernc.org/sqlite"
)

func init() {
	sqlite.MustRegisterDeterministicScalarFunction("chat_evidence", 2, func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
		text, _ := args[0].(string)
		word, _ := args[1].(string)
		return chatEvidence(text, word), nil
	})
}

func chatEvidence(text, word string) string {
	runes := []rune(text)
	folded := make([]rune, len(runes))
	for i, r := range runes {
		folded[i] = unicode.ToLower(r)
	}
	start := 0
	if before, _, found := strings.Cut(string(folded), word); found {
		start = max(0, utf8.RuneCountInString(before)-50)
	}
	return string(runes[start:min(len(runes), start+240)])
}

const chatMessages = "kind IN ('user_message','assistant_message')"

func initChatSearch(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var exists bool
	if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='chat_fts')").Scan(&exists); err != nil {
		return err
	}
	if exists {
		return tx.Commit()
	}
	_, err = tx.Exec(`CREATE VIRTUAL TABLE chat_fts USING fts5(body);
 CREATE TRIGGER chat_fts_insert AFTER INSERT ON items WHEN new.kind IN ('user_message','assistant_message') BEGIN
 INSERT INTO chat_fts(rowid,body) VALUES(new.rowid,json_extract(new.payload_json,'$.text')); END;
 CREATE TRIGGER chat_fts_update AFTER UPDATE OF payload_json ON items WHEN new.kind IN ('user_message','assistant_message') BEGIN
 DELETE FROM chat_fts WHERE rowid=old.rowid;
 INSERT INTO chat_fts(rowid,body) VALUES(new.rowid,json_extract(new.payload_json,'$.text')); END;
 CREATE TRIGGER chat_fts_delete AFTER DELETE ON items WHEN old.kind IN ('user_message','assistant_message') BEGIN
 DELETE FROM chat_fts WHERE rowid=old.rowid; END;` + chatBackfill)
	if err != nil {
		return err
	}
	return tx.Commit()
}

const chatBackfill = "INSERT INTO chat_fts(rowid,body) SELECT rowid,json_extract(payload_json,'$.text') FROM items WHERE " + chatMessages

func (s *Store) RebuildChatSearch() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("DELETE FROM chat_fts; " + chatBackfill); err != nil {
		return err
	}
	return tx.Commit()
}

type ChatHit struct {
	Archived      bool    `json:"archived,omitempty"`
	Open          bool    `json:"open"`
	Folder        string  `json:"folder"`
	CreatedAt     string  `json:"createdAt"`
	Preview       string  `json:"preview"`
	LatestMessage string  `json:"latestMessage,omitempty"`
	Evidence      string  `json:"evidence,omitempty"`
	HasMessages   bool    `json:"hasMessages"`
	Relevance     float64 `json:"relevance,omitempty"`
	ID            string  `json:"id"`
	Title         string  `json:"title"`
	Provider      string  `json:"provider"`
	Model         string  `json:"model"`
	UpdatedAt     string  `json:"updatedAt"`
	WorkspaceID   string  `json:"workspaceId"`
}

func (s *Store) ArchivedChatPath(id string) (string, error) {
	var path string
	err := s.db.QueryRow(`SELECT l.path FROM archived_thread_locations l JOIN threads t ON t.id=l.thread_id
		JOIN projects p ON p.path=t.repo WHERE t.id=? AND t.archived AND t.workspace_id='' AND p.hidden_at IS NULL`, id).Scan(&path)
	return path, err
}

func restoreChatWorkspace(tx *sql.Tx, t *model.Thread) error {
	err := tx.QueryRow(`SELECT w.id,w.path FROM workspaces w JOIN projects p ON p.id=w.project_id
		WHERE w.path=COALESCE((SELECT path FROM archived_thread_locations WHERE thread_id=?),NULLIF(?,''),?)
		AND p.path=? AND p.hidden_at IS NULL AND json_extract(w.data,'$.hiddenAt') IS NULL AND NOT w.is_archived AND NOT w.is_sleeping
		AND w.archived_checkout IS NULL AND NOT COALESCE(w.prunable,0) ORDER BY w.is_main DESC LIMIT 1`, t.ID, t.Worktree, t.Repo, t.Repo).Scan(&t.WorkspaceID, &t.WorkspacePath)
	if errors.Is(err, sql.ErrNoRows) {
		return errors.New("The original workspace is unavailable")
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE threads SET workspace_id=? WHERE id=?", t.WorkspaceID, t.ID); err != nil {
		return err
	}
	_, err = tx.Exec("DELETE FROM archived_thread_locations WHERE thread_id=?", t.ID)
	return err
}

func (s *Store) SearchChats(workspace, query string) ([]ChatHit, error) {
	return s.SearchChatsInScope(workspace, "workspace", query)
}

func (s *Store) SearchChatsInScope(workspace, scope, query string) ([]ChatHit, error) {
	const detachedPath = `COALESCE((SELECT path FROM archived_thread_locations WHERE thread_id=t.id),NULLIF(t.worktree,''),t.repo)`
	filter := `t.workspace_id=? OR (t.workspace_id='' AND ` + detachedPath + `=(SELECT path FROM workspaces WHERE id=?))`
	args := []any{workspace, workspace}
	switch scope {
	case "projectless":
		filter = "t.workspace_id='' AND t.repo='' AND t.worktree='' AND t.archived=0"
		args = nil
	case "project":
		filter = `t.workspace_id IN (SELECT id FROM workspaces WHERE project_id=(SELECT project_id FROM workspaces WHERE id=?) AND json_extract(data,'$.hiddenAt') IS NULL) OR
 (t.workspace_id='' AND t.repo=(SELECT path FROM projects WHERE id=(SELECT project_id FROM workspaces WHERE id=?)))`
		args = []any{workspace, workspace}
	case "task":
		filter = `t.workspace_id IN (SELECT id FROM workspaces WHERE ` + taskScope + `)`
		args = []any{workspace, workspace}
	case "all":
		filter = `t.workspace_id IN (SELECT w.id FROM workspaces w JOIN projects p ON p.id=w.project_id WHERE p.hidden_at IS NULL AND json_extract(w.data,'$.hiddenAt') IS NULL) OR
 (t.workspace_id='' AND t.repo IN (SELECT path FROM projects WHERE hidden_at IS NULL))`
		args = nil
	}
	columns := `SELECT t.id,t.title,t.provider,t.model,t.updated_at,t.created_at,t.archived AND t.outcome='',
 EXISTS(SELECT 1 FROM workspace_layouts l,json_each(l.layout_json,'$.tabs') tab WHERE l.workspace_id=t.workspace_id
 AND json_extract(tab.value,'$.contentType')='agent-session' AND json_extract(tab.value,'$.entityId')=t.id),
 COALESCE((SELECT path FROM workspaces WHERE id=t.workspace_id),` + detachedPath + `),
 COALESCE((SELECT substr(json_extract(payload_json,'$.text'),1,240) FROM items
 WHERE thread_id=t.id AND kind='user_message' ORDER BY rowid LIMIT 1),''),
 COALESCE((SELECT CASE kind WHEN 'user_message' THEN 'User: ' ELSE 'Assistant: ' END || substr(json_extract(payload_json,'$.text'),1,240) FROM items
 WHERE thread_id=t.id AND ` + chatMessages + ` ORDER BY rowid DESC LIMIT 1),''),
 EXISTS(SELECT 1 FROM items WHERE thread_id=t.id AND ` + chatMessages + `),
 COALESCE(NULLIF(t.workspace_id,''),(SELECT w.id FROM workspaces w JOIN projects p ON p.id=w.project_id WHERE w.path=` + detachedPath + ` AND p.path=t.repo AND p.hidden_at IS NULL AND json_extract(w.data,'$.hiddenAt') IS NULL ORDER BY w.is_archived,w.is_main DESC LIMIT 1),'')`
	query = strings.ToLower(strings.TrimSpace(query))
	words := strings.Fields(query)
	stmt := columns + ",NULL,'' FROM threads t"
	if len(words) > 0 {
		terms := make([]string, len(words))
		for i, word := range words {
			terms[i] = `"` + strings.ReplaceAll(word, `"`, `""`) + `"*`
		}
		stmt = `WITH matches AS (SELECT items.thread_id, MIN(chat_fts.rank) AS rating,
 chat_evidence(json_extract(items.payload_json,'$.text'),?) AS evidence
 FROM chat_fts JOIN items ON items.rowid=chat_fts.rowid WHERE chat_fts MATCH ? GROUP BY items.thread_id) ` +
			columns + ",matches.rating,COALESCE(matches.evidence,'') FROM threads t LEFT JOIN matches ON matches.thread_id=t.id"
		args = append([]any{words[0], strings.Join(terms, " AND ")}, args...)
		if scope == "projectless" {
			filter += " AND (matches.thread_id IS NOT NULL OR instr(unicode_lower(t.title),?)>0)"
			args = append(args, query)
		}
	}
	rows, err := s.db.Query(stmt+" WHERE ("+filter+") ORDER BY t.updated_at DESC,t.id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	hits := []ChatHit{}
	for rows.Next() {
		var hit ChatHit
		var rank sql.NullFloat64
		if err := rows.Scan(&hit.ID, &hit.Title, &hit.Provider, &hit.Model, &hit.UpdatedAt, &hit.CreatedAt, &hit.Archived, &hit.Open, &hit.Folder,
			&hit.Preview, &hit.LatestMessage, &hit.HasMessages, &hit.WorkspaceID, &rank, &hit.Evidence); err != nil {
			return nil, err
		}
		if len(words) > 0 {
			title := strings.ToLower(hit.Title)
			switch {
			case title == query:
				hit.Relevance = 3
			case strings.Contains(title, query):
				hit.Relevance = 2
			case rank.Valid:
				hit.Relevance = -rank.Float64 / (1 - rank.Float64)
			case scope != "projectless" && strings.Contains(strings.ToLower(strings.Join([]string{hit.Folder, hit.Provider, hit.Model}, " ")), query):
				hit.Relevance = 0
			default:
				continue
			}
		}
		hits = append(hits, hit)
	}
	return hits, rows.Err()
}

type ChatPreviewMessage struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

const (
	replayTurns = 20
	replayRunes = 8_000
)

func (s *Store) ChatReplay(threadID string) ([]json.RawMessage, error) {
	rows, err := s.db.Query(`SELECT user,assistant FROM (
		SELECT t.turn_index AS position,
			COALESCE((SELECT group_concat(text, char(10)||char(10)) FROM (SELECT json_extract(i.payload_json,'$.text') AS text FROM items i WHERE i.turn_id=t.id AND i.kind='user_message' ORDER BY i.seq_order,i.rowid)),'') AS user,
			COALESCE((SELECT group_concat(text, char(10)||char(10)) FROM (SELECT json_extract(i.payload_json,'$.text') AS text FROM items i WHERE i.turn_id=t.id AND i.kind='assistant_message' ORDER BY i.seq_order,i.rowid)),'') AS assistant
		FROM turns t WHERE t.thread_id=? AND t.status NOT IN ('reverted','running') ORDER BY t.turn_index DESC LIMIT ?
	) WHERE user!='' OR assistant!='' ORDER BY position`, threadID, replayTurns)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	history := []json.RawMessage{}
	for rows.Next() {
		var entry struct {
			User      string `json:"user"`
			Assistant string `json:"assistant"`
		}
		if err := rows.Scan(&entry.User, &entry.Assistant); err != nil {
			return nil, err
		}
		entry.User, entry.Assistant = clipReplay(entry.User), clipReplay(entry.Assistant)
		raw, err := json.Marshal(entry)
		if err != nil {
			return nil, err
		}
		history = append(history, raw)
	}
	return history, rows.Err()
}

func clipReplay(text string) string {
	runes := []rune(text)
	if len(runes) <= replayRunes {
		return text
	}
	return "…" + string(runes[len(runes)-replayRunes:])
}

func (s *Store) ChatFirstPrompt(threadID string) (string, error) {
	var text sql.NullString
	err := s.db.QueryRow(`SELECT json_extract(i.payload_json,'$.text') FROM items i JOIN turns t ON t.id=i.turn_id
        WHERE i.thread_id=? AND i.kind='user_message' AND t.status!='reverted'
        AND COALESCE(json_extract(i.payload_json,'$.text'),'')!=''
        ORDER BY t.turn_index, i.seq_order, i.rowid LIMIT 1`, threadID).Scan(&text)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return text.String, err
}

type ChatPreviewFile struct {
	Path    string `json:"path"`
	Added   int    `json:"added,omitempty"`
	Deleted int    `json:"deleted,omitempty"`
}

func (s *Store) ChatPreviewFiles(threadID string) ([]ChatPreviewFile, error) {
	rows, err := s.db.Query(`SELECT change.value->>'path', COALESCE(change.value->>'added',0), COALESCE(change.value->>'deleted',0)
 FROM (SELECT i.payload_json FROM items i JOIN turns t ON t.id=i.turn_id
 WHERE i.thread_id=? AND i.kind='file_change' AND t.status!='reverted'
 ORDER BY t.turn_index DESC,i.seq_order DESC,i.rowid DESC LIMIT 1) latest,
 json_each(latest.payload_json,'$.changes') change WHERE change.value->>'path' != '' LIMIT 3`, threadID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var files []ChatPreviewFile
	for rows.Next() {
		var file ChatPreviewFile
		if err := rows.Scan(&file.Path, &file.Added, &file.Deleted); err != nil {
			return nil, err
		}
		files = append(files, file)
	}
	return files, rows.Err()
}

func (s *Store) ChatMessages(threadID string, offset int, preview bool) ([]ChatPreviewMessage, error) {
	return s.chatMessages(threadID, offset, preview, false)
}

func (s *Store) ChatMessagesLatest(threadID string, offset int) ([]ChatPreviewMessage, error) {
	return s.chatMessages(threadID, offset, false, true)
}

func (s *Store) chatMessages(threadID string, offset int, preview, latest bool) ([]ChatPreviewMessage, error) {
	order, body, limit := "ASC", "json_extract(i.payload_json,'$.text')", 50
	if preview {
		order, body, limit = "DESC", "substr(json_extract(i.payload_json,'$.text'),1,800)", 3
	}
	if latest {
		order = "DESC"
	}
	rows, err := s.db.Query(`SELECT role, text FROM (
        SELECT CASE i.kind WHEN 'user_message' THEN 'User' ELSE 'Assistant' END AS role,
        `+body+` AS text, t.turn_index AS turn_order, i.seq_order AS item_order, i.rowid AS tie
        FROM items i JOIN turns t ON t.id=i.turn_id
        WHERE i.thread_id=? AND i.kind IN ('user_message','assistant_message') AND t.status!='reverted'
        AND COALESCE(json_extract(i.payload_json,'$.text'),'')!=''
        ORDER BY turn_order `+order+`,item_order `+order+`,tie `+order+` LIMIT ? OFFSET ?
    ) ORDER BY turn_order,item_order,tie`, threadID, limit, max(0, offset))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	messages := []ChatPreviewMessage{}
	for rows.Next() {
		var message ChatPreviewMessage
		if err := rows.Scan(&message.Role, &message.Text); err != nil {
			return nil, err
		}
		messages = append(messages, message)
	}
	return messages, rows.Err()
}
