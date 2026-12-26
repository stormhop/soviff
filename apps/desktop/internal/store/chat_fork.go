package store

import (
	"database/sql"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"time"
)

func (s *Store) ForkChat(source model.Thread, id, remote string, through int) error {
	now := time.Now().UTC()
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		_, err := tx.Exec(`INSERT INTO threads(id,workspace_id,repo,title,provider,model,settings_json,status,created_at,updated_at,remote_id,meta_json)
 SELECT ?,workspace_id,repo,title || ' (fork)',provider,model,settings_json,'idle',?,?,?,CASE WHEN json_extract(meta_json,'$.issue') IS NULL THEN '{}' ELSE json_object('issue',json_extract(meta_json,'$.issue')) END FROM threads WHERE id=?`, id, formatTime(now), formatTime(now), remote, source.ID)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(`INSERT INTO turns(id,thread_id,turn_index,status,started_at,working_at,ended_at,usage_json)
 SELECT ?||id,?,turn_index,status,started_at,working_at,ended_at,usage_json FROM turns WHERE thread_id=? AND turn_index<=? AND status!='reverted'`, id, id, source.ID, through)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(`INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
 SELECT ?||i.id,?,t.id,i.seq_order,i.kind,i.status,i.payload_json FROM items i JOIN turns t ON t.id=?||i.turn_id AND t.thread_id=? WHERE i.thread_id=?`, id, id, id, id, source.ID)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(`INSERT INTO approvals(id,thread_id,turn_id,item_id,kind,tool,summary,command,paths_json,options_json,status,decision,auto_decision,rule_json,created_at,resolved_at)
 SELECT ?||a.id,?,t.id,CASE WHEN a.item_id='' THEN '' ELSE ?||a.item_id END,a.kind,a.tool,a.summary,a.command,a.paths_json,a.options_json,a.status,a.decision,a.auto_decision,a.rule_json,a.created_at,a.resolved_at FROM approvals a JOIN turns t ON t.id=?||a.turn_id AND t.thread_id=? WHERE a.thread_id=? AND a.status!='pending'`, id, id, id, id, id, source.ID)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(`INSERT INTO provider_turns(local_turn,remote_thread,remote_turn)
 SELECT t.id,CASE WHEN p.remote_thread IN ('claude-transcript','claude-prompt') THEN p.remote_thread WHEN p.remote_thread=? THEN ? ELSE ? END,p.remote_turn FROM provider_turns p JOIN turns t ON t.id=?||p.local_turn AND t.thread_id=? WHERE p.remote_thread IN (?,?) OR p.remote_thread IN ('claude-transcript','claude-prompt')`, source.RemoteID+"#last", remote+"#last", remote, id, id, source.RemoteID, source.RemoteID+"#last")
		if err != nil {
			return nil, err
		}
		t, err := loadThreadTx(tx, id)
		if err != nil {
			return nil, err
		}
		ev, err := s.appendEventTx(tx, model.Event{ThreadID: id, Time: now, Type: model.EventThreadCreated, Data: []byte(mustJSON(t))})
		return []model.Event{ev}, err
	})
	return err
}
