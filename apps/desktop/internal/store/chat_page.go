package store

import (
	"database/sql"
	"encoding/json"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func readChatItems(rows *sql.Rows) ([]model.Item, error) {
	defer rows.Close()
	items := []model.Item{}
	for rows.Next() {
		var it model.Item
		var payload string
		if err := rows.Scan(&it.ID, &it.TurnID, &it.Kind, &it.Status, &payload, &it.Preview); err != nil {
			return nil, err
		}
		it.Payload = json.RawMessage(payload)
		items = append(items, it)
	}
	return items, rows.Err()
}

func (s *Store) ChatPage(thread string, offset int) ([]model.Item, error) {
	if offset < 0 {
		offset = 0
	}
	rows, err := s.db.Query("SELECT id,turn_id,kind,status,payload_json,0 FROM items WHERE thread_id=? ORDER BY seq_order,rowid LIMIT 200 OFFSET ?", thread, offset)
	if err != nil {
		return nil, err
	}
	return readChatItems(rows)
}

func (s *Store) ChatMatches(thread, query string) ([]string, error) {
	rows, err := s.db.Query(`SELECT i.id FROM items i JOIN turns t ON t.id=i.turn_id WHERE i.thread_id=? AND t.status!='reverted' AND instr(lower(i.payload_json),lower(?))>0 ORDER BY i.seq_order,i.rowid`, thread, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
