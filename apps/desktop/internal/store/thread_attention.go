package store

import (
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func (s *Store) ThreadNotificationsMuted(id string, fallback bool) (bool, error) {
	var muted bool
	err := s.db.QueryRow("SELECT coalesce(json_extract(meta_json,'$.notificationsMuted'),?) FROM threads WHERE id=?", fallback, id).Scan(&muted)
	return muted, err
}

func (s *Store) ChangeThreadAttention(id, action string) (model.Event, error) {
	var event model.Event
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		t, err := loadThreadTx(tx, id)
		if err != nil {
			return nil, err
		}
		switch action {
		case "read", "unread":
		case "mute", "unmute":
			w, err := readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", t.WorkspaceID))
			if err != nil {
				return nil, err
			}
			muted := action == "mute"
			t.NotificationsMuted = nil
			if muted != w.IsMuted {
				t.NotificationsMuted = &muted
			}
			if _, err := tx.Exec("UPDATE threads SET meta_json=? WHERE id=?", encodeThreadMeta(t), id); err != nil {
				return nil, err
			}
		default:
			return nil, errors.New("Unknown session action")
		}
		data := map[string]any{"action": action, "notificationsMuted": t.NotificationsMuted}
		event, err = s.appendEventTx(tx, model.Event{ThreadID: id, Type: model.EventThreadAttention, Data: json.RawMessage(mustJSON(data))})
		if err != nil {
			return nil, err
		}
		events := []model.Event{event}
		return s.withWorkspaceStatus(tx, id, func() ([]model.Event, error) {
			switch action {
			case "unread":
				_, err = tx.Exec("INSERT INTO thread_attention(thread_id,seq) VALUES (?,?) ON CONFLICT(thread_id) DO UPDATE SET seq=excluded.seq", id, event.Seq)
			case "read":
				if _, err := tx.Exec("INSERT INTO thread_reads(thread_id,seq) VALUES (?,?) ON CONFLICT(thread_id) DO UPDATE SET seq=excluded.seq", id, event.Seq); err != nil {
					return nil, err
				}
				return s.updateActivity(tx, events, "read", "UPDATE activity SET read_at=? WHERE thread_id=? AND cleared=0 AND read_at=''", formatTime(event.Time), id)
			}
			return events, err
		})
	})
	return event, err
}
