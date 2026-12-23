package store

import (
	"database/sql"
	"errors"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func migrateChatTitles(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.Exec("INSERT OR IGNORE INTO settings(key,value,updated_at) VALUES('chatTitleMigration','1',CURRENT_TIMESTAMP)")
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n == 0 {
		return err
	}
	if _, err := tx.Exec(`UPDATE settings SET value=json_set(value,'$.generatedChatTitles',json('true')) WHERE key='app' AND json_valid(value)`); err != nil {
		return err
	}
	rows, err := tx.Query(`SELECT id, (
  SELECT json_extract(i.payload_json,'$.text') FROM turns t JOIN items i ON i.turn_id=t.id
  WHERE t.thread_id=threads.id AND t.status!='reverted' AND i.kind='user_message'
  AND trim(json_extract(i.payload_json,'$.text'))!=''
  ORDER BY t.turn_index, i.seq_order, i.rowid LIMIT 1
 ) FROM threads WHERE trim(title) IN ('','New chat','New thread')`)
	if err != nil {
		return err
	}
	defer rows.Close()
	titles := make(map[string]string)
	for rows.Next() {
		var id string
		var prompt sql.NullString
		if err := rows.Scan(&id, &prompt); err != nil {
			return err
		}
		if title := model.ChatTitle(prompt.String); title != "" {
			titles[id] = title
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for id, title := range titles {
		if _, err := tx.Exec("UPDATE threads SET title=? WHERE id=?", title, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) FirstPrompt(threadID string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var prompt string
	err := s.db.QueryRow(`SELECT json_extract(i.payload_json,'$.text') FROM turns t JOIN items i ON i.turn_id=t.id
  WHERE t.thread_id=? AND t.status!='reverted' AND i.kind='user_message'
  AND trim(json_extract(i.payload_json,'$.text'))!=''
  ORDER BY t.turn_index, i.seq_order, i.rowid LIMIT 1`, threadID).Scan(&prompt)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return prompt, err
}
