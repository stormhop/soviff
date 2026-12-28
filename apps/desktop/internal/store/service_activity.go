package store

import (
	"database/sql"
	"errors"
	"slices"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func (s *Store) serviceActivities() ([]Activity, error) {
	rows, err := s.db.Query("SELECT id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,count,created_at,read_at FROM service_activity WHERE cleared=0 ORDER BY created_at DESC LIMIT 500")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []Activity
	for rows.Next() {
		var a Activity
		if err := rows.Scan(&a.ID, &a.SpaceID, &a.Service, &a.AccountID, &a.ProjectID, &a.Kind, &a.Context, &a.Item, &a.Actor, &a.Title, &a.Body, &a.URL, &a.Count, &a.CreatedAt, &a.ReadAt); err != nil {
			return nil, err
		}
		list = append(list, a)
	}
	return list, rows.Err()
}

func (s *Store) serviceActivityChanged(tx *sql.Tx, action string, result sql.Result) ([]model.Event, error) {
	if n, err := result.RowsAffected(); err != nil || n == 0 {
		return nil, err
	}
	event, err := s.catalogEvent(tx, "activity.updated", map[string]string{"action": action})
	return []model.Event{event}, err
}

func (s *Store) ServiceActivity(id string) (*Activity, error) {
	return firstActivity(s.db, remoteEvents, "WHERE id=?", id)
}

func (s *Store) AddServiceEvents(events []Activity) ([]Activity, error) {
	events = slices.Clone(events)
	slices.SortStableFunc(events, func(a, b Activity) int { return parseTime(a.CreatedAt).Compare(parseTime(b.CreatedAt)) })
	var changes []Activity
	byID := make(map[string]int)
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		if _, err := tx.Exec("DELETE FROM service_activity WHERE created_at<?", formatTime(time.Now().AddDate(0, 0, -30))); err != nil {
			return nil, err
		}
		for _, a := range events {
			count := 1
			var created, read string
			var known int
			var cleared bool
			err := tx.QueryRow("SELECT created_at,read_at,count,cleared FROM service_activity WHERE id=?", a.ID).Scan(&created, &read, &known, &cleared)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return nil, err
			}
			if err == nil {
				if !parseTime(a.CreatedAt).After(parseTime(created)) {
					continue
				}
				if read == "" && !cleared {
					count += known
				}
			}
			if _, err := tx.Exec(`INSERT OR REPLACE INTO service_activity(id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,count,created_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, a.ID, a.SpaceID, a.Service, a.AccountID, a.ProjectID, a.Kind, a.Context, a.Item, a.Actor, a.Title, a.Body, a.URL, count, formatTime(parseTime(a.CreatedAt))); err != nil {
				return nil, err
			}
			a.Count = count
			if i, ok := byID[a.ID]; ok {
				changes[i] = a
			} else {
				byID[a.ID] = len(changes)
				changes = append(changes, a)
			}
		}
		if len(changes) == 0 {
			return nil, nil
		}
		event, err := s.catalogEvent(tx, "activity.updated", map[string]string{"action": "services"})
		return []model.Event{event}, err
	})
	if err != nil {
		return nil, err
	}
	return changes, nil
}

func (s *Store) RemoveServiceEvents(spaceID, service string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		result, err := tx.Exec("DELETE FROM service_activity WHERE space_id=? AND service=?", spaceID, service)
		if err != nil {
			return nil, err
		}
		return s.serviceActivityChanged(tx, "services", result)
	})
	return err
}
