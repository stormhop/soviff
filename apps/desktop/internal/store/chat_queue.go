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

func (s *Store) PopQueuedMessageByID(threadID, queueID string) (model.QueuedMessage, bool, error) {
	var popped model.QueuedMessage
	var found bool
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		list, err := loadQueueTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		idx := slices.IndexFunc(list, func(q model.QueuedMessage) bool { return q.ID == queueID })
		if idx < 0 {
			return nil, nil
		}
		popped = list[idx]
		found = true
		if _, err := tx.Exec(`DELETE FROM queue WHERE id=?`, queueID); err != nil {
			return nil, err
		}
		remaining := append(append([]model.QueuedMessage{}, list[:idx]...), list[idx+1:]...)
		ev, err := s.appendEventTx(tx, model.Event{ThreadID: threadID, Type: model.EventQueueUpdated, Data: []byte(mustJSON(remaining))})
		return []model.Event{ev}, err
	})
	return popped, found, err
}

func (s *Store) MarkQueueItemReturned(threadID, queueID, returnErr string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec(`UPDATE queue SET meta_json=json_set(meta_json,'$.state','returned','$.returnError',?) WHERE thread_id=? AND id=?`, returnErr, threadID, queueID); err != nil {
			return nil, err
		}
		list, err := loadQueueTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		ev, err := s.appendEventTx(tx, model.Event{ThreadID: threadID, Type: model.EventQueueUpdated, Data: []byte(mustJSON(list))})
		return []model.Event{ev}, err
	})
	return err
}

func (s *Store) ClearChatQueue(threadID string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec(`DELETE FROM queue WHERE thread_id=?`, threadID); err != nil {
			return nil, err
		}
		t, err := loadThreadTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		var evs []model.Event
		if t.QueuePaused || t.QueuePauseReason != "" {
			t.QueuePaused = false
			t.QueuePauseReason = ""
			if _, err := tx.Exec(`UPDATE threads SET meta_json=? WHERE id=?`, encodeThreadMeta(t), threadID); err != nil {
				return nil, err
			}
			if up, err := s.threadUpdateTx(tx, threadID, ""); err == nil {
				evs = append(evs, up)
			}
		}
		ev, err := s.appendEventTx(tx, model.Event{ThreadID: threadID, Type: model.EventQueueUpdated, Data: []byte("[]")})
		if err != nil {
			return nil, err
		}
		return append(evs, ev), nil
	})
	return err
}

func (s *Store) PopAllWaitingQueue(threadID string) ([]model.QueuedMessage, error) {
	var popped []model.QueuedMessage
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		list, err := loadQueueTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		var remaining []model.QueuedMessage
		for _, q := range list {
			if q.State == "returned" {
				remaining = append(remaining, q)
				continue
			}
			popped = append(popped, q)
			if _, err := tx.Exec(`DELETE FROM queue WHERE id=?`, q.ID); err != nil {
				return nil, err
			}
		}
		if len(popped) == 0 {
			return nil, nil
		}
		if remaining == nil {
			remaining = []model.QueuedMessage{}
		}
		ev, err := s.appendEventTx(tx, model.Event{ThreadID: threadID, Type: model.EventQueueUpdated, Data: []byte(mustJSON(remaining))})
		return []model.Event{ev}, err
	})
	return popped, err
}

func (s *Store) SetQueuePause(threadID string, paused bool, reason string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		t, err := loadThreadTx(tx, threadID)
		if err != nil {
			return nil, err
		}
		if t.QueuePaused == paused && t.QueuePauseReason == reason {
			return nil, nil
		}
		t.QueuePaused = paused
		t.QueuePauseReason = reason
		if _, err := tx.Exec(`UPDATE threads SET meta_json=? WHERE id=?`, encodeThreadMeta(t), threadID); err != nil {
			return nil, err
		}
		up, err := s.threadUpdateTx(tx, threadID, "")
		return []model.Event{up}, err
	})
	return err
}
