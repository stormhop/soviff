package store

import (
	"database/sql"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type ImportedTurn struct {
	ID       string
	PromptID string
	AnswerID string
	Prompt   string
	Answer   string
	Started  time.Time
	Ended    time.Time
}

type RemoteThreadLocation struct {
	ID          string
	WorkspaceID string
}

type ChatImport struct {
	RemoteID  string
	CreatedAt time.Time
	UpdatedAt time.Time
	Turns     []ImportedTurn
}

func (s *Store) ImportThread(thread model.Thread, history ChatImport) (model.Thread, model.Event, error) {
	thread.RemoteID, thread.CreatedAt, thread.UpdatedAt = history.RemoteID, history.CreatedAt, history.UpdatedAt
	if len(history.Turns) > 0 {
		thread.Status = model.ThreadCompleted
	}
	return s.createThread(thread, false, history.Turns)
}
func insertImportedTurns(tx *sql.Tx, threadID string, turns []ImportedTurn) error {
	for i, t := range turns {
		if _, err := tx.Exec(`INSERT INTO turns (id, thread_id, turn_index, status, started_at, ended_at, usage_json, checkpoint_before, checkpoint_after) VALUES (?, ?, ?, 'completed', ?, ?, ?, '', '')`,
			t.ID, threadID, i+1, formatTime(t.Started), formatTime(t.Ended), mustJSON(model.Usage{})); err != nil {
			return err
		}
		for _, it := range []struct {
			id, text string
			kind     model.ItemKind
		}{{t.PromptID, t.Prompt, model.ItemUserMessage}, {t.AnswerID, t.Answer, model.ItemAssistantMessage}} {
			if strings.TrimSpace(it.text) == "" {
				continue
			}
			if _, err := tx.Exec(`INSERT INTO items (id, thread_id, turn_id, seq_order, kind, status, payload_json) VALUES (?, ?, ?, (SELECT COALESCE(MAX(seq_order), 0) + 1 FROM items WHERE thread_id=?), ?, ?, ?)`,
				it.id, threadID, t.ID, threadID, string(it.kind), string(model.ItemCompleted), mustJSON(model.MessagePayload{Text: it.text})); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Store) ThreadsByRemote(remotes []string) (map[string]string, error) {
	out := map[string]string{}
	if len(remotes) == 0 {
		return out, nil
	}
	args := make([]any, len(remotes))
	for i, r := range remotes {
		args[i] = r
	}
	rows, err := s.db.Query(`SELECT remote_id, id FROM threads WHERE remote_id IN (?`+strings.Repeat(",?", len(remotes)-1)+`) ORDER BY updated_at`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var remote, id string
		if err := rows.Scan(&remote, &id); err != nil {
			return nil, err
		}
		out[remote] = id
	}
	return out, rows.Err()
}

func (s *Store) ThreadLocationsByRemote(remotes []string) (map[string]RemoteThreadLocation, error) {
	out := map[string]RemoteThreadLocation{}
	for start := 0; start < len(remotes); start += 500 {
		end := min(start+500, len(remotes))
		batch := remotes[start:end]
		args := make([]any, len(batch))
		for i, remote := range batch {
			args[i] = remote
		}
		rows, err := s.db.Query(`SELECT remote_id,id,workspace_id FROM threads WHERE remote_id IN (?`+strings.Repeat(",?", len(batch)-1)+`) ORDER BY updated_at`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var remote string
			var location RemoteThreadLocation
			if err := rows.Scan(&remote, &location.ID, &location.WorkspaceID); err != nil {
				rows.Close()
				return nil, err
			}
			out[remote] = location
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}
	return out, nil
}

func (s *Store) ChatLinkMessage(workspaceID, threadID, itemID string) (string, error) {
	var message string
	err := s.db.QueryRow(`SELECT coalesce(nullif(json_extract(i.payload_json,'$.text'),''),json_extract(i.payload_json,'$.summary'),'') FROM items i JOIN threads t ON t.id=i.thread_id WHERE t.workspace_id=? AND t.id=? AND i.id=?`, workspaceID, threadID, itemID).Scan(&message)
	return message, err
}

func (s *Store) ChatMediaSource(workspaceID, threadID, itemID, path string) (string, bool, error) {
	var message string
	var attached bool
	err := s.db.QueryRow(`SELECT coalesce(nullif(json_extract(i.payload_json,'$.text'),''),json_extract(i.payload_json,'$.summary'),''),
		i.kind='user_message' AND EXISTS (
			SELECT 1 FROM json_each(i.payload_json,'$.attachments') a
			WHERE json_extract(a.value,'$.kind')='file' AND (json_extract(a.value,'$.mimeType') LIKE 'image/%' OR json_extract(a.value,'$.mimeType') LIKE 'video/%')
			AND json_extract(a.value,'$.path')=?
		)
		FROM items i JOIN threads t ON t.id=i.thread_id
		WHERE t.workspace_id=? AND t.id=? AND i.id=?`, path, workspaceID, threadID, itemID).Scan(&message, &attached)
	return message, attached, err
}
