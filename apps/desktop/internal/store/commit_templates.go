package store

import (
	"errors"
	"strings"
)

type CommitTemplate struct {
	ID        string `json:"id"`
	Scope     string `json:"scope"`
	Label     string `json:"label"`
	Text      string `json:"text"`
	Mode      string `json:"mode"`
	Pinned    bool   `json:"pinned"`
	SortOrder int    `json:"sortOrder"`
}

const spaceTemplateScope = "space:"

func (s *Store) MoveSpaceTemplates(from, to string) error {
	_, err := s.db.Exec("UPDATE commit_templates SET scope=? WHERE scope=?", spaceTemplateScope+to, spaceTemplateScope+from)
	return err
}

func (s *Store) CommitTemplates(op, project, space string, tpl CommitTemplate) (any, error) {
	switch op {
	case "commit-templates/save":
		if tpl.Mode == "" {
			tpl.Mode = "replace"
		}
		if tpl.ID == "" || tpl.Scope == "" || strings.TrimSpace(tpl.Label) == "" || strings.TrimSpace(tpl.Text) == "" || (tpl.Mode != "replace" && tpl.Mode != "prefix") {
			return nil, errors.New("Enter a label, text and scope")
		}
		tpl.Label = strings.TrimSpace(tpl.Label)
		pinned := 0
		if tpl.Pinned {
			pinned = 1
		}
		_, err := s.db.Exec(
			"INSERT INTO commit_templates(id,scope,label,text,mode,pinned,sort_order) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET scope=excluded.scope,label=excluded.label,text=excluded.text,mode=excluded.mode,pinned=excluded.pinned,sort_order=excluded.sort_order",
			tpl.ID, tpl.Scope, tpl.Label, tpl.Text, tpl.Mode, pinned, tpl.SortOrder,
		)
		return tpl, err
	case "commit-templates/delete":
		_, err := s.db.Exec("DELETE FROM commit_templates WHERE id=?", tpl.ID)
		return true, err
	}
	rows, err := s.db.Query(
		"SELECT id,scope,label,text,mode,pinned,sort_order FROM commit_templates WHERE ?='' OR scope IN ('global',?,?) ORDER BY CASE scope WHEN 'global' THEN 2 WHEN ? THEN 1 ELSE 0 END, pinned DESC, sort_order ASC, label ASC, id ASC",
		project, project, spaceTemplateScope+space, spaceTemplateScope+space,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CommitTemplate{}
	for rows.Next() {
		var item CommitTemplate
		var pinned int
		if err := rows.Scan(&item.ID, &item.Scope, &item.Label, &item.Text, &item.Mode, &pinned, &item.SortOrder); err != nil {
			return nil, err
		}
		item.Pinned = pinned != 0
		out = append(out, item)
	}
	return out, rows.Err()
}
