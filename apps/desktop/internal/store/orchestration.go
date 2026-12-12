package store

import "github.com/stormhop/soviff/apps/desktop/internal/orchestration"

func (s *Store) Orchestration(host orchestration.Host) *orchestration.Service {
	return orchestration.New(s.db, host)
}

func (s *Store) MailInChat(thread, prompt string) bool {
	var present bool
	e := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM queue WHERE thread_id=? AND prompt=? UNION ALL SELECT 1 FROM items WHERE thread_id=? AND kind='user_message' AND json_extract(payload_json,'$.text')=?)`, thread, prompt, thread, prompt).Scan(&present)
	return e == nil && present
}
