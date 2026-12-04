package automations

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

func (a *Automation) validate(now time.Time) error {
	a.Name = strings.TrimSpace(a.Name)
	if a.WorkspaceMode == "new-worktree" {
		a.WorkspaceID = ""
	}
	if a.Time == "" {
		a.Time = "09:00"
	}
	if a.Name == "" || a.ProjectID == "" || a.Agent == "" || strings.TrimSpace(a.Prompt) == "" || len(a.Prompt) > 64000 {
		return errors.New("Choose a project and agent, enter a name and a prompt of up to 64,000 bytes")
	}
	if a.WorkspaceMode != "existing" && a.WorkspaceMode != "new-worktree" || a.WorkspaceMode == "existing" && a.WorkspaceID == "" {
		return errors.New("Choose a workspace")
	}
	if a.SessionMode != "fresh" && (a.SessionMode != "reuse" || a.WorkspaceMode != "existing") {
		return errors.New("Reuse requires an existing workspace")
	}
	switch a.PermissionMode {
	case "ask", "accept-edits", "auto", "full-access", "own":
	default:
		return errors.New("Choose a permission mode")
	}
	if a.PrecheckTimeoutSec == 0 {
		a.PrecheckTimeoutSec = 60
	}
	if a.TimeoutSec == 0 {
		a.TimeoutSec = 3600
	}
	if a.PrecheckTimeoutSec < 1 || a.TimeoutSec < 1 || a.MissedRunGraceSec < 0 || a.TimeoutSec > 31536000 || a.PrecheckTimeoutSec > 31536000 || a.MissedRunGraceSec > 31536000 {
		return errors.New("Invalid timeout or grace period")
	}
	next, err := a.next(now)
	a.NextRun = next
	if !a.Enabled {
		a.NextRun = time.Time{}
	}
	return err
}

type Change struct {
	Kind string
	Data any
}
type Write func(func(*sql.Tx) ([]Change, error)) error
type scanner interface{ Scan(...any) error }

func read[T any](row scanner) (T, error) {
	var value T
	var data []byte
	if err := row.Scan(&data); err != nil {
		return value, err
	}
	err := json.Unmarshal(data, &value)
	return value, err
}
func collect[T any](rows *sql.Rows, err error) ([]T, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	values := []T{}
	for rows.Next() {
		v, e := read[T](rows)
		if e != nil {
			return nil, e
		}
		values = append(values, v)
	}
	return values, rows.Err()
}
