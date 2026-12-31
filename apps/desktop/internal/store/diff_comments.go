package store

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type DiffComment struct {
	EntityID string `json:"entityId,omitempty"`
	ID       string `json:"id"`
	Path     string `json:"path"`
	Side     string `json:"side"`
	Start    int    `json:"start"`
	End      int    `json:"end"`
	Anchor   string `json:"text"`
	Body     string `json:"body"`
	Status   string `json:"status"`
	Outdated bool   `json:"outdated"`
}

const commentSchema = `CREATE TABLE IF NOT EXISTS diff_comments(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, entity_id TEXT NOT NULL,path TEXT NOT NULL,side TEXT NOT NULL,start_line INTEGER NOT NULL,end_line INTEGER NOT NULL,anchor_text TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open', outdated INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); CREATE INDEX IF NOT EXISTS diff_comments_workspace ON diff_comments(workspace_id,entity_id,path);`

func (s *Store) DiffComments(ws, entity string) ([]DiffComment, error) {
	return s.diffComments("workspace_id=? AND entity_id=?", ws, entity)
}

func (s *Store) OpenWorkspaceDiffComments(ws string) ([]DiffComment, error) {
	return s.diffComments("workspace_id=? AND status!='resolved'", ws)
}

func (s *Store) diffComments(condition string, args ...any) ([]DiffComment, error) {
	rows, err := s.db.Query("SELECT id,entity_id,path,side,start_line,end_line,anchor_text,body,status,outdated FROM diff_comments WHERE "+condition+" ORDER BY created_at,rowid", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DiffComment{}
	for rows.Next() {
		var c DiffComment
		if err = rows.Scan(&c.ID, &c.EntityID, &c.Path, &c.Side, &c.Start, &c.End, &c.Anchor, &c.Body, &c.Status, &c.Outdated); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}
func (s *Store) ChangeDiffComment(ws, entity, action string, c DiffComment, ids []string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		var err error
		switch action {
		case "add":
			if !filepath.IsLocal(c.Path) || c.Start < 1 || c.End < c.Start || strings.Count(c.Anchor, "\n") != c.End-c.Start || (c.Side != "original" && c.Side != "modified") || strings.TrimSpace(c.Body) == "" {
				return nil, errors.New("Invalid review note")
			}
			_, err = tx.Exec("INSERT INTO diff_comments(id,workspace_id,entity_id,path,side,start_line,end_line,anchor_text,body) VALUES(?,?,?,?,?,?,?,?,?)", rand.Text(), ws, entity, c.Path, c.Side, c.Start, c.End, c.Anchor, c.Body)
		case "reply":
			if strings.TrimSpace(c.Body) == "" {
				return nil, errors.New("Empty reply")
			}
			_, err = tx.Exec("UPDATE diff_comments SET body=body||?,status='open' WHERE workspace_id=? AND entity_id=? AND id=?", "\n\nReply: "+c.Body, ws, entity, c.ID)
		case "resolve", "reopen":
			status := "resolved"
			if action == "reopen" {
				status = "open"
			}
			_, err = tx.Exec("UPDATE diff_comments SET status=? WHERE workspace_id=? AND entity_id=? AND id=?", status, ws, entity, c.ID)
		case "delete":
			_, err = tx.Exec("DELETE FROM diff_comments WHERE workspace_id=? AND entity_id=? AND id=?", ws, entity, c.ID)
		case "sent":
			for _, id := range ids {
				_, err = tx.Exec("UPDATE diff_comments SET status='sent' WHERE workspace_id=? AND entity_id=? AND id=? AND status!='resolved'", ws, entity, id)
				if err != nil {
					break
				}
			}
		default:
			return nil, errors.New("Unknown note action")
		}
		if err != nil {
			return nil, err
		}
		ev, err := s.catalogEvent(tx, "diff.comments.changed", map[string]string{"workspaceId": ws, "entityId": entity})
		return []model.Event{ev}, err
	})
	return err
}
func anchorLine(source, anchor string, prior int) int {
	lines := strings.Split(strings.ReplaceAll(source, "\r\n", "\n"), "\n")
	needle := strings.Split(strings.ReplaceAll(anchor, "\r\n", "\n"), "\n")
	best := 0
	distance := len(lines) + prior
	for i := 0; i+len(needle) <= len(lines); i++ {
		if lines[i] != needle[0] {
			continue
		}
		match := true
		for j, line := range needle {
			if line != lines[i+j] {
				match = false
				break
			}
		}
		if match {
			d := i + 1 - prior
			if d < 0 {
				d = -d
			}
			if d < distance {
				distance = d
				best = i + 1
			}
		}
	}
	return best
}
func (s *Store) ReanchorDiff(ws, entity, path, left, right string) error {
	notes, err := s.DiffComments(ws, entity)
	if err != nil {
		return err
	}
	for _, c := range notes {
		if c.Path != path {
			continue
		}
		src := right
		if c.Side == "original" {
			src = left
		}
		start := anchorLine(src, c.Anchor, c.Start)
		outdated := start == 0
		if outdated {
			start = c.Start
		}
		if start == c.Start && outdated == c.Outdated {
			continue
		}
		_, err = s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
			_, e := tx.Exec("UPDATE diff_comments SET start_line=?,end_line=?,outdated=? WHERE id=? AND start_line=?", start, start+c.End-c.Start, outdated, c.ID, c.Start)
			if e != nil {
				return nil, e
			}
			ev, e := s.catalogEvent(tx, "diff.comments.changed", map[string]string{"workspaceId": ws, "entityId": entity})
			return []model.Event{ev}, e
		})
		if err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) TurnDiffRefs(ws, thread string, index int, turnID string) (string, string, error) {
	var before, after string
	err := s.db.QueryRow(`SELECT COALESCE(MAX(CASE WHEN c.phase='before' THEN c.commit_hash END),''), COALESCE(MAX(CASE WHEN c.phase='after' THEN c.commit_hash END),'') FROM checkpoints c JOIN turns t ON t.id=c.turn_id JOIN threads h ON h.id=t.thread_id LEFT JOIN checkpoint_details d ON d.id=c.id WHERE COALESCE(json_extract(d.payload,'$.workspaceId'),h.workspace_id)=? AND ((h.id=? AND t.turn_index=?) OR t.id=?)`, ws, thread, index, turnID).Scan(&before, &after)
	if err == nil && (before == "" || after == "") {
		err = errors.New("Turn checkpoints unavailable")
	}
	return before, after, err
}
