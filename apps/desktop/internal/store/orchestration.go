package store

import (
	"database/sql"
	"encoding/json"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
)

func (s *Store) Orchestration(host orchestration.Host) *orchestration.Service {
	return orchestration.New(s.db, host)
}

func (s *Store) MailInChat(thread, prompt string) bool {
	var present bool
	e := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM queue WHERE thread_id=? AND prompt=? UNION ALL SELECT 1 FROM items WHERE thread_id=? AND kind='user_message' AND json_extract(payload_json,'$.text')=?)`, thread, prompt, thread, prompt).Scan(&present)
	return e == nil && present
}

func (s *Store) TeamDecisions() (map[string]bool, error) {
	rows, err := s.db.Query("SELECT id FROM threads WHERE archived=0 AND " + orchestration.NeedsDecision("threads.id"))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	waiting := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		waiting[id] = true
	}
	return waiting, rows.Err()
}

func (s *Store) PublishThread(id string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		t, err := loadThreadTx(tx, id)
		if err != nil {
			return nil, err
		}
		data, err := json.Marshal(t)
		if err != nil {
			return nil, err
		}
		event, err := s.appendEventTx(tx, model.Event{ThreadID: id, Type: model.EventThreadUpdated, Time: time.Now().UTC(), Data: data})
		return []model.Event{event}, err
	})
	return err
}
