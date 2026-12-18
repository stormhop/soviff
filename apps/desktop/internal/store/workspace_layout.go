package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"log"
	"math"
	"reflect"
	"slices"
)

type layoutNode struct {
	Type      string      `json:"type"`
	GroupID   string      `json:"groupId,omitempty"`
	Direction string      `json:"direction,omitempty"`
	Ratio     float64     `json:"ratio,omitempty"`
	First     *layoutNode `json:"first,omitempty"`
	Second    *layoutNode `json:"second,omitempty"`
}
type layoutGroup struct {
	ID         string   `json:"id"`
	WorktreeID string   `json:"worktreeId"`
	Active     *string  `json:"activeTabId"`
	Order      []string `json:"tabOrder"`
	Recent     []string `json:"recentTabIds,omitempty"`
}
type workspaceLayout struct {
	Root   *layoutNode      `json:"root"`
	Groups []layoutGroup    `json:"groups"`
	Tabs   []map[string]any `json:"tabs"`
	Active string           `json:"activeGroupId"`
}

func repairLayout(id string, data []byte) ([]byte, bool) {
	var original workspaceLayout
	if json.Unmarshal(data, &original) != nil {
		original = workspaceLayout{}
	}
	next := workspaceLayout{Tabs: []map[string]any{}}
	groups := map[string]*layoutGroup{}
	records := map[string]layoutGroup{}
	for _, g := range original.Groups {
		records[g.ID] = g
	}
	var walk func(*layoutNode) *layoutNode
	walk = func(n *layoutNode) *layoutNode {
		if n == nil {
			return nil
		}
		if n.Type == "split" {
			a, b := walk(n.First), walk(n.Second)
			if a == nil {
				return b
			}
			if b == nil {
				return a
			}
			d := n.Direction
			if d != "vertical" {
				d = "horizontal"
			}
			r := n.Ratio
			if r != 0 {
				r = math.Max(.15, math.Min(.85, r))
			}
			return &layoutNode{Type: "split", Direction: d, First: a, Second: b, Ratio: r}
		}
		if n.Type != "leaf" || n.GroupID == "" || groups[n.GroupID] != nil || len(groups) >= 6 {
			return nil
		}
		g := layoutGroup{ID: n.GroupID, WorktreeID: id, Order: []string{}}
		groups[n.GroupID] = &g
		return &layoutNode{Type: "leaf", GroupID: n.GroupID}
	}
	next.Root = walk(original.Root)
	if next.Root == nil {
		next.Root = walk(&layoutNode{Type: "leaf", GroupID: "main"})
	}
	first := next.Root
	for first.Type == "split" {
		first = first.First
	}
	next.Active = original.Active
	if groups[next.Active] == nil {
		next.Active = first.GroupID
	}
	owners := map[string]string{}
	for _, t := range original.Tabs {
		key, _ := t["id"].(string)
		entity, _ := t["entityId"].(string)
		kind, _ := t["contentType"].(string)
		if key == "" || entity == "" || owners[key] != "" || !slices.Contains([]string{"terminal", "editor", "diff", "git-graph", "check-details", "agent-session"}, kind) {
			continue
		}
		gid, _ := t["groupId"].(string)
		if groups[gid] == nil {
			gid = next.Active
		}
		copy := map[string]any{}
		for k, v := range t {
			copy[k] = v
		}
		copy["worktreeId"] = id
		copy["groupId"] = gid
		if _, ok := copy["label"].(string); !ok {
			copy["label"] = entity
		}
		for _, k := range []string{"customLabel", "generatedLabel", "color", "agentSessionAgent"} {
			if copy[k] != nil {
				if _, ok := copy[k].(string); !ok {
					delete(copy, k)
				}
			}
		}
		owners[key] = gid
		next.Tabs = append(next.Tabs, copy)
	}
	var collect func(*layoutNode)
	collect = func(n *layoutNode) {
		if n.Type == "split" {
			collect(n.First)
			collect(n.Second)
			return
		}
		g := groups[n.GroupID]
		old := records[g.ID]
		seenOrder := make(map[string]bool, len(old.Order))
		add := func(key string) {
			if owners[key] != g.ID || seenOrder[key] {
				return
			}
			seenOrder[key] = true
			g.Order = append(g.Order, key)
		}
		for _, key := range old.Order {
			add(key)
		}
		for _, tab := range next.Tabs {
			add(tab["id"].(string))
		}
		seenRecent := make(map[string]bool, len(old.Recent))
		for _, key := range old.Recent {
			if owners[key] == g.ID && !seenRecent[key] {
				g.Recent = append(g.Recent, key)
				seenRecent[key] = true
			}
		}
		if old.Active != nil && owners[*old.Active] == g.ID {
			g.Active = old.Active
		} else if len(g.Order) > 0 {
			g.Active = &g.Order[0]
		}
		next.Groups = append(next.Groups, *g)
	}
	collect(next.Root)
	out, _ := json.Marshal(next)
	return out, !reflect.DeepEqual(original, next)
}

var ErrLayoutChanged = errors.New("New tabs were added to this workspace")

func (s *Store) WorkspaceLayout(id string, input json.RawMessage) (json.RawMessage, error) {
	return s.WorkspaceLayoutWithKnownTabs(id, input, nil)
}

func (s *Store) WorkspaceLayoutWithKnownTabs(id string, input json.RawMessage, knownTabs []string) (json.RawMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id == "" {
		return nil, errors.New("Workspace ID required")
	}
	if _, err := s.Workspace(id); err != nil {
		return nil, err
	}
	write := input != nil
	if !write {
		var stored []byte
		err := s.db.QueryRow("SELECT layout_json FROM workspace_layouts WHERE workspace_id=?", id).Scan(&stored)
		input = stored
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
	}
	out, repaired := repairLayout(id, input)
	if repaired {
		log.Printf("Repaired workspace layout %q", id)
	}
	if write || repaired {
		result, err := s.db.Exec(`INSERT INTO workspace_layouts(workspace_id,layout_json,updated_at)
			VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(workspace_id) DO UPDATE
			SET layout_json=excluded.layout_json, updated_at=excluded.updated_at
			WHERE ? OR NOT EXISTS (
				SELECT json_extract(value,'$.id') FROM json_each(workspace_layouts.layout_json,'$.tabs')
				EXCEPT SELECT value FROM json_each(?)
			)`, id, string(out), knownTabs == nil, mustJSON(knownTabs))
		if err != nil {
			return nil, err
		}
		if count, err := result.RowsAffected(); err != nil {
			return nil, err
		} else if count == 0 {
			return nil, ErrLayoutChanged
		}
	}
	return out, nil
}

func (s *Store) RemoveTerminalTabs() error {
	return s.removeEntityTabs("terminal", "", "pty.cleared")
}
func (s *Store) RemoveWorkerTabs(thread string) error {
	return s.removeEntityTabs("agent-session", thread, "orchestration.worker.closed")
}
func (s *Store) removeEntityTabs(kind, entity, event string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		rows, err := tx.Query("SELECT workspace_id,layout_json FROM workspace_layouts")
		if err != nil {
			return nil, err
		}
		layouts := map[string][]byte{}
		for rows.Next() {
			var id string
			var raw []byte
			if err = rows.Scan(&id, &raw); err != nil {
				rows.Close()
				return nil, err
			}
			var layout workspaceLayout
			if err = json.Unmarshal(raw, &layout); err != nil {
				rows.Close()
				return nil, err
			}
			before := len(layout.Tabs)
			layout.Tabs = slices.DeleteFunc(layout.Tabs, func(tab map[string]any) bool {
				return tab["contentType"] == kind && (entity == "" || tab["entityId"] == entity)
			})
			if before != len(layout.Tabs) {
				raw, _ = json.Marshal(layout)
				layouts[id], _ = repairLayout(id, raw)
			}
		}
		if err = rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
		for id, raw := range layouts {
			if _, err = tx.Exec("UPDATE workspace_layouts SET layout_json=?,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=?", string(raw), id); err != nil {
				return nil, err
			}
		}
		ev, err := s.catalogEvent(tx, model.EventType(event), map[string]string{"threadId": entity})
		return []model.Event{ev}, err
	})
	return err
}

func (s *Store) PaletteTabs() (map[string]json.RawMessage, error) {
	rows, err := s.db.Query("SELECT workspace_id, json_extract(layout_json,'$.tabs') FROM workspace_layouts WHERE workspace_id!=?", ScratchpadWorkspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	tabs := map[string]json.RawMessage{}
	for rows.Next() {
		var id string
		var data []byte
		if err := rows.Scan(&id, &data); err != nil {
			return nil, err
		}
		if len(data) > 0 {
			tabs[id] = data
		}
	}
	return tabs, rows.Err()
}
