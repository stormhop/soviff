package store

import (
	"database/sql"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"strings"
)

type QuickCommand struct {
	ID        string `json:"id"`
	Scope     string `json:"scope"`
	Kind      string `json:"kind"`
	Label     string `json:"label"`
	Text      string `json:"text"`
	SortOrder int    `json:"sortOrder"`
	Enter     bool   `json:"enter"`
}

func (s *Store) QuickCommands(op, project string, q QuickCommand) (any, error) {
	switch op {
	case "quick-commands/save":
		if q.ID == "" || q.Scope == "" || strings.TrimSpace(q.Label) == "" || q.Text == "" || (q.Kind != "terminal" && q.Kind != "prompt") {
			return nil, errors.New("Enter a label, text and scope")
		}
		_, err := s.db.Exec("INSERT INTO quick_commands VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET scope=excluded.scope,kind=excluded.kind,label=excluded.label,text=excluded.text,sort_order=excluded.sort_order,enter_key=excluded.enter_key", q.ID, q.Scope, q.Kind, q.Label, q.Text, q.SortOrder, q.Enter)
		return q, err
	case "quick-commands/delete":
		_, err := s.db.Exec("DELETE FROM quick_commands WHERE id=?", q.ID)
		return true, err
	}
	rows, err := s.db.Query("SELECT id,scope,kind,label,text,sort_order,enter_key FROM quick_commands WHERE ?='' OR scope IN ('global',?) ORDER BY sort_order,label,id", project, project)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []QuickCommand{}
	for rows.Next() {
		var q QuickCommand
		if err := rows.Scan(&q.ID, &q.Scope, &q.Kind, &q.Label, &q.Text, &q.SortOrder, &q.Enter); err != nil {
			return nil, err
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

func (s *Store) TerminalEvent(kind string, data any) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		e, err := s.catalogEvent(tx, model.EventType(kind), data)
		return []model.Event{e}, err
	})
	return err
}
