package store

import (
	"context"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

type ObservedWindow struct {
	usage.Window
	Observed string `json:"observed"`
}

func (s *Store) RecordUsageWindows(key string, windows []usage.Window, now time.Time) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	strongest := make(map[[2]int64]usage.Window, len(windows))
	for _, w := range windows {
		if w.Reset <= 0 {
			continue
		}
		key := [2]int64{int64(w.Minutes), w.Reset}
		if existing, ok := strongest[key]; !ok || existing.Used < w.Used {
			strongest[key] = w
		}
	}
	for _, w := range strongest {
		if _, err = tx.Exec(`INSERT INTO usage_windows VALUES(?,?,?,?,?) ON CONFLICT(account_key,minutes,reset)
 DO UPDATE SET used=excluded.used,observed=excluded.observed WHERE used!=excluded.used AND observed<=excluded.observed`, key, w.Minutes, w.Reset, w.Used, formatTime(now)); err != nil {
			return err
		}
	}
	_, err = tx.Exec("DELETE FROM usage_windows WHERE account_key=? AND observed<?", key, now.UTC().AddDate(0, 0, -90).Format(time.DateOnly))
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) UsageWindows(ctx context.Context, key, start string) ([]ObservedWindow, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT minutes,reset,used,observed FROM usage_windows WHERE account_key=? AND observed>=? ORDER BY observed DESC,minutes,reset", key, start)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []ObservedWindow{}
	for rows.Next() {
		var w ObservedWindow
		if err = rows.Scan(&w.Minutes, &w.Reset, &w.Used, &w.Observed); err != nil {
			return nil, err
		}
		result = append(result, w)
	}
	return result, rows.Err()
}
