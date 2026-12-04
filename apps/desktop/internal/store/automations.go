package store

import (
	"database/sql"
	"encoding/json"

	"github.com/stormhop/hunklo/apps/desktop/internal/automations"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func (s *Store) Automations(target func(automations.Automation) (string, error), launch automations.Launch) (*automations.Service, error) {
	return automations.New(s.db, func(change func(*sql.Tx) ([]automations.Change, error)) error {
		_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
			changes, err := change(tx)
			if err != nil {
				return nil, err
			}
			var events []model.Event
			for _, c := range changes {
				ev, err := s.catalogEvent(tx, model.EventType(c.Kind), c.Data)
				if err != nil {
					return nil, err
				}
				events = append(events, ev)
			}
			return events, nil
		})
		return err
	}, target, launch)
}
func (s *Store) AutomationTurn(id string) (string, model.Usage, error) {
	var status string
	var raw []byte
	var usage model.Usage
	err := s.db.QueryRow("SELECT status,usage_json FROM turns WHERE id=?", id).Scan(&status, &raw)
	if err == nil && len(raw) > 0 {
		err = json.Unmarshal(raw, &usage)
	}
	return status, usage, err
}
