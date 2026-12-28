package store

import (
	"database/sql"
	"errors"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func (s *Store) CopyProjectlessChat(source model.Thread, target model.Thread) (model.Thread, error) {
	now := time.Now().UTC()
	target.CreatedAt, target.UpdatedAt = now, now
	target.Status = model.ThreadCompleted
	target.CopiedHistory = true
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		current, err := loadThreadTx(tx, source.ID)
		if err != nil {
			return nil, err
		}
		if !current.IsProjectless() || current.Archived || current.Status != source.Status || !current.UpdatedAt.Equal(source.UpdatedAt) {
			return nil, errors.New("Conversation changed or is still running")
		}
		events, err := s.insertThread(tx, &target, false, nil, now)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(`INSERT INTO turns(id,thread_id,turn_index,status,started_at,working_at,ended_at,usage_json)
   SELECT ?||id,?,turn_index,'completed',started_at,working_at,ended_at,'{}'
   FROM turns WHERE thread_id=? AND status!='reverted'`, target.ID, target.ID, source.ID)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(`INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
   SELECT ?||i.id,?,t.id,i.seq_order,i.kind,i.status,i.payload_json FROM items i
   JOIN turns t ON t.id=?||i.turn_id AND t.thread_id=?
   WHERE i.thread_id=? AND i.kind IN ('user_message','assistant_message') ORDER BY i.seq_order,i.rowid`,
			target.ID, target.ID, target.ID, target.ID, source.ID)
		return events, err
	})
	return target, err
}
