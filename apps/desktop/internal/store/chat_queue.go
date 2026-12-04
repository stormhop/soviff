package store

import (
	"database/sql"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"slices"
	"strings"
)

func (s *Store) UpdateChatQueue(threadID, id, prompt string, order []string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		list, err := loadQueueTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		if order != nil {
			if len(order) != len(list) {
				return nil, errors.New("Queue changed")
			}
			keys := make([]string, len(list))
			current := map[string]bool{}
			for i, q := range list {
				current[q.ID] = true
				keys[i] = formatTime(q.CreatedAt) + q.ID
			}
			slices.Sort(keys)
			for i, id := range order {
				if !current[id] {
					return nil, errors.New("Queue changed")
				}
				delete(current, id)
				if _, err = tx.Exec("UPDATE queue SET meta_json=json_set(meta_json,'$.order',?) WHERE id=?", keys[i], id); err != nil {
					return nil, err
				}
			}
		} else {
			i := slices.IndexFunc(list, func(q model.QueuedMessage) bool { return q.ID == id })
			if i < 0 {
				return nil, ErrNotFound
			}
			prompt = strings.TrimSpace(prompt)
			if prompt == "" || model.TurnInputSize(prompt, list[i].Attachments) > 64000 {
				return nil, errors.New("Invalid queued prompt")
			}
			if _, err = tx.Exec("UPDATE queue SET prompt=? WHERE id=?", prompt, id); err != nil {
				return nil, err
			}
		}
		list, err = loadQueueTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		ev, err := s.appendEventTx(tx, model.Event{ThreadID: threadID, Type: model.EventQueueUpdated, Data: []byte(mustJSON(list))})
		return []model.Event{ev}, err
	})
	return err
}

func (s *Store) RecordSteer(threadID, queueID string, item model.Item) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		result, err := tx.Exec("DELETE FROM queue WHERE thread_id=? AND id=?", threadID, queueID)
		if err != nil {
			return nil, err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return nil, ErrNotFound
		}
		events, err := s.recordChatItemTx(tx, threadID, item)
		if err != nil {
			return nil, err
		}
		queue, err := loadQueueTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		ev, err := s.appendEventTx(tx, model.Event{ThreadID: threadID, Type: model.EventQueueUpdated, Data: []byte(mustJSON(queue))})
		return append(events, ev), err
	})
	return err
}
