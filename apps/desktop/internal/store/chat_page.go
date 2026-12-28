package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/chatmarkdown"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/util"
)

func (s *Store) HandoffMessages(id string) ([]model.Item, error) {
	rows, err := s.db.Query(`SELECT id,turn_id,kind,status,payload_json,0 FROM items WHERE rowid IN(
        (SELECT rowid FROM items WHERE thread_id=? AND kind='user_message' AND length(trim(json_extract(payload_json,'$.text'),char(9,10,13,32)))>0 ORDER BY seq_order,rowid LIMIT 1),
        (SELECT rowid FROM items WHERE thread_id=? AND kind='assistant_message' AND length(trim(json_extract(payload_json,'$.text'),char(9,10,13,32)))>0 ORDER BY seq_order DESC,rowid DESC LIMIT 1)
    ) ORDER BY seq_order,rowid`, id, id)
	if err != nil {
		return nil, err
	}
	return readChatItems(rows)
}

func (s *Store) ThreadMetadata(id string) (model.Thread, error) {
	var t model.Thread
	err := s.db.QueryRow(`SELECT id,workspace_id,repo,worktree,remote_id,title,provider,COALESCE((SELECT path FROM workspaces WHERE id=threads.workspace_id),'') FROM threads WHERE id=?`, id).Scan(&t.ID, &t.WorkspaceID, &t.Repo, &t.Worktree, &t.RemoteID, &t.Title, &t.Provider, &t.WorkspacePath)
	return t, err
}

func (s *Store) RetryCandidates() ([]model.ThreadSnapshot, error) {
	rows, err := s.db.Query(`SELECT t.id,t.repo,t.meta_json,r.id,r.started_at,i.id,i.payload_json
        FROM threads t JOIN turns r ON r.id=(SELECT id FROM turns WHERE thread_id=t.id ORDER BY turn_index DESC,rowid DESC LIMIT 1)
        JOIN items i ON i.id=(SELECT id FROM items WHERE turn_id=r.id AND kind='error' ORDER BY seq_order DESC,rowid DESC LIMIT 1)
        WHERE t.status='failed' AND t.archived=0 AND NOT EXISTS(SELECT 1 FROM workspaces w JOIN projects p ON p.id=w.project_id WHERE w.id=t.workspace_id AND (p.hidden_at IS NOT NULL OR json_extract(w.data,'$.hiddenAt') IS NOT NULL))`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []model.ThreadSnapshot
	for rows.Next() {
		var t model.Thread
		var turn model.Turn
		var item model.Item
		var started, meta, payload string
		if err := rows.Scan(&t.ID, &t.Repo, &meta, &turn.ID, &started, &item.ID, &payload); err != nil {
			return nil, err
		}
		applyThreadMeta(&t, meta)
		t.Status = model.ThreadFailed
		turn.StartedAt = parseTime(started)
		item.TurnID = turn.ID
		item.Kind = model.ItemError
		item.Payload = json.RawMessage(payload)
		result = append(result, model.ThreadSnapshot{Thread: t, Turns: []model.Turn{turn}, Items: []model.Item{item}})
	}
	return result, rows.Err()
}

func readChatItems(rows *sql.Rows) ([]model.Item, error) {
	defer rows.Close()
	items := []model.Item{}
	for rows.Next() {
		var it model.Item
		var payload string
		if err := rows.Scan(&it.ID, &it.TurnID, &it.Kind, &it.Status, &payload, &it.Preview); err != nil {
			return nil, err
		}
		it.Payload = json.RawMessage(payload)
		items = append(items, it)
	}
	return items, rows.Err()
}

const (
	historyWindowSize = 800
	wholeMessageBytes = 512 << 10
)

type ChatCursor struct {
	Before  string
	After   string
	Target  string
	Forward bool
}

func chatWindow(tx *sql.Tx, id string, c ChatCursor) ([]model.Item, string, string, error) {
	args := []any{id}
	where := ""
	full := 200
	if c.Before != "" {
		where = " AND (seq_order,rowid)<(SELECT seq_order,rowid FROM items WHERE thread_id=? AND id=?)"
		args = append(args, id, c.Before)
		full = 0
	}
	if c.Target != "" {
		err := tx.QueryRow(`SELECT id FROM items WHERE thread_id=? AND
           (seq_order,rowid)<=(SELECT seq_order,rowid FROM items WHERE thread_id=? AND id=?)
           ORDER BY seq_order DESC,rowid DESC LIMIT 1 OFFSET ?`, id, id, c.Target, historyWindowSize/2).Scan(&c.After)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, "", "", err
		}
		c.Forward = true
	}
	if c.After != "" {
		where += " AND (seq_order,rowid)>(SELECT seq_order,rowid FROM items WHERE thread_id=? AND id=?)"
		args = append(args, id, c.After)
	}
	order := "seq_order DESC,rowid DESC"
	if c.Forward {
		order = "seq_order,rowid"
	}
	args = append(args, historyWindowSize+1, wholeMessageBytes, full)
	rows, err := tx.Query(`WITH page AS (
      SELECT rowid AS r,seq_order,id,turn_id,kind,status,payload_json
      FROM items WHERE thread_id=?`+where+` ORDER BY `+order+` LIMIT ?
    ), ranked AS (
      SELECT *,row_number() OVER (ORDER BY seq_order DESC,r DESC) AS position,
        kind IN ('user_message','assistant_message') AND sum(CASE WHEN kind IN ('user_message','assistant_message') THEN length(payload_json) ELSE 0 END)
          OVER (ORDER BY seq_order DESC,r DESC ROWS UNBOUNDED PRECEDING)<=? AS message FROM page
    ), marked AS (
      SELECT *,position<=? OR status='in_progress' OR message AS whole FROM ranked
    )
    SELECT id,turn_id,kind,status,
      CASE WHEN whole THEN payload_json
        WHEN json_extract(payload_json,'$.phase') IS NULL THEN json_object('text',substr(json_extract(payload_json,'$.text'),1,192))
        ELSE json_object('text',substr(json_extract(payload_json,'$.text'),1,192),'phase',json_extract(payload_json,'$.phase')) END,
      NOT whole FROM marked ORDER BY seq_order,r`, args...)
	if err != nil {
		return nil, "", "", err
	}
	items, err := readChatItems(rows)
	if err != nil {
		return nil, "", "", err
	}
	if c.Before != "" && len(items) == 0 {
		return nil, "", "", ErrNotFound
	}
	if c.Target != "" && !slices.ContainsFunc(items, func(it model.Item) bool { return it.ID == c.Target }) {
		return nil, "", "", ErrNotFound
	}
	var before, after string
	if len(items) > historyWindowSize {
		if c.Forward {
			items = items[:historyWindowSize]
			after = items[len(items)-1].ID
		} else {
			items = items[1:]
			before = items[0].ID
		}
	}
	if c.Forward && c.After != "" {
		before = items[0].ID
	}
	return items, before, after, nil
}

func (s *Store) EarlierChat(id string, cursor ChatCursor) (model.ThreadSnapshot, error) {
	if cursor.Before == "" {
		return model.ThreadSnapshot{}, ErrNotFound
	}
	return s.readChat(id, chatReadPreview, cursor)
}

func (s *Store) ChatPageFrom(thread, first string) ([]model.Item, error) {
	rows, err := s.db.Query(`SELECT id,turn_id,kind,status,payload_json,0 FROM items WHERE thread_id=?
        AND (seq_order,rowid)>=(SELECT seq_order,rowid FROM items WHERE thread_id=? AND id=?)
        ORDER BY seq_order,rowid LIMIT 200`, thread, thread, first)
	if err != nil {
		return nil, err
	}
	return readChatItems(rows)
}

func (s *Store) ChatPage(thread string, offset int) ([]model.Item, error) {
	if offset < 0 {
		offset = 0
	}
	rows, err := s.db.Query("SELECT id,turn_id,kind,status,payload_json,0 FROM items WHERE thread_id=? ORDER BY seq_order,rowid LIMIT 200 OFFSET ?", thread, offset)
	if err != nil {
		return nil, err
	}
	return readChatItems(rows)
}

type ChatMatch struct {
	ID    string `json:"id"`
	Count int    `json:"count"`
}

func (s *Store) ChatMatches(ctx context.Context, thread, query string) ([]string, error) {
	matches, err := s.ChatMatchCounts(ctx, thread, query)
	if err != nil {
		return nil, err
	}
	ids := make([]string, len(matches))
	for i, m := range matches {
		ids[i] = m.ID
	}
	return ids, nil
}

func (s *Store) ChatMatchCounts(ctx context.Context, thread, query string) ([]ChatMatch, error) {
	needle := strings.ToLower(strings.TrimSpace(query))
	matches := []ChatMatch{}
	if needle == "" {
		return matches, nil
	}
	rows, err := s.db.QueryContext(ctx, `SELECT i.id,i.kind,
        CASE WHEN i.kind IN ('assistant_message','reasoning')
          THEN coalesce(nullif(json_extract(i.payload_json,'$.text'),''),json_extract(i.payload_json,'$.summary'),'')
          ELSE i.payload_json END
        FROM items i JOIN turns t ON t.id=i.turn_id
        WHERE i.thread_id=? AND t.status!='reverted' ORDER BY i.seq_order,i.rowid`, thread)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var hit ChatMatch
		var kind model.ItemKind
		var data []byte
		if err := rows.Scan(&hit.ID, &kind, &data); err != nil {
			return nil, err
		}
		for _, field := range chatSearchFields(kind, data) {
			hit.Count += strings.Count(strings.ToLower(field), needle)
		}
		if hit.Count > 0 {
			matches = append(matches, hit)
		}
	}
	return matches, rows.Err()
}

func chatMarkdownText(markdown string) string {
	if !strings.ContainsAny(markdown, "{*_`~[]<>&\\#\n") {
		return markdown
	}
	source := []byte(markdown)
	root := chatmarkdown.Parse(source)
	var result strings.Builder
	_ = ast.Walk(root, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		if node.Type() == ast.TypeBlock && result.Len() > 0 {
			result.WriteByte('\n')
		}
		switch n := node.(type) {
		case *ast.Image:
			return ast.WalkSkipChildren, nil
		case *ast.AutoLink:
			result.Write(n.Label(source))
		case *ast.FencedCodeBlock, *ast.CodeBlock, *ast.HTMLBlock:
			result.Write(node.Lines().Value(source))
		case *ast.RawHTML:
			result.Write(n.Segments.Value(source))
		case *ast.String:
			result.Write(n.Value)
		case *ast.Text:
			value := n.Value(source)
			if _, code := n.Parent().(*ast.CodeSpan); !code {
				value = util.ResolveEntityNames(util.ResolveNumericReferences(util.UnescapePunctuations(value)))
			}
			result.Write(value)
			if n.SoftLineBreak() {
				result.WriteByte(' ')
			} else if n.HardLineBreak() {
				result.WriteByte('\n')
			}
		}
		return ast.WalkContinue, nil
	})
	return result.String()
}

func chatPromptText(prompt string) string {
	head, rest, ok := strings.Cut(prompt, "\n")
	if !ok || (head != "> Replying to my earlier message:" && !(strings.HasPrefix(head, "> Replying to the earlier message from ") && strings.HasSuffix(head, ":"))) {
		return prompt
	}
	quote, body, _ := strings.Cut(rest, "\n\n")
	var result strings.Builder
	for line := range strings.SplitSeq(quote, "\n") {
		if line != ">" && !strings.HasPrefix(line, "> ") {
			return prompt
		}
		result.WriteString(strings.TrimPrefix(strings.TrimPrefix(line, ">"), " "))
		result.WriteByte('\n')
	}
	result.WriteString(body)
	return result.String()
}

func chatSearchFields(kind model.ItemKind, data []byte) []string {
	switch kind {
	case model.ItemUserMessage:
		var p struct {
			Text        string
			Attachments []struct{ Kind, Label, Path string }
		}
		if json.Unmarshal(data, &p) != nil {
			return nil
		}
		prompt, context, _ := strings.Cut(p.Text, "\n\n--- Current review context ---\n")
		fields := []string{chatPromptText(prompt)}
		for line := range strings.SplitSeq(context, "\n") {
			if name, ok := strings.CutPrefix(line, "File:"); ok {
				fields = append(fields, strings.TrimSpace(name))
				break
			}
		}
		for _, a := range p.Attachments {
			if a.Kind == "image" {
				continue
			}
			name := a.Path
			if name == "" || strings.HasPrefix(name, "/") && a.Label != "" {
				name = a.Label
			}
			fields = append(fields, name)
		}
		return fields
	case model.ItemAssistantMessage, model.ItemReasoning:
		return []string{chatMarkdownText(string(data))}
	case model.ItemCommand:
		var p model.CommandPayload
		if json.Unmarshal(data, &p) != nil {
			return nil
		}
		if p.Action != "" && p.Target != "" {
			return []string{p.Target, p.Cwd, p.Output}
		}
		return []string{p.Command, p.Cwd, p.Output}
	case model.ItemFileChange:
		var p model.FileChangePayload
		if json.Unmarshal(data, &p) != nil {
			return nil
		}
		fields := []string{p.Error}
		for _, change := range p.Changes {
			fields = append(fields, change.Path)
			if p.Error == "" {
				fields = append(fields, change.Diff)
			}
		}
		return fields
	case model.ItemRead:
		var p model.ReadPayload
		if json.Unmarshal(data, &p) != nil {
			return nil
		}
		if p.Output == "" {
			p.Output = p.Summary
		}
		return []string{p.Path, p.Output}
	case model.ItemSearch:
		var p model.SearchPayload
		if json.Unmarshal(data, &p) == nil {
			return []string{p.Query, p.Path, p.Output}
		}
	case model.ItemMCPTool:
		var p model.MCPToolPayload
		if json.Unmarshal(data, &p) == nil {
			return []string{p.Server, p.Tool, p.Input, p.Output}
		}
	case model.ItemWeb:
		var p model.WebPayload
		if json.Unmarshal(data, &p) != nil {
			return nil
		}
		fields := []string{p.Query, p.URL, p.Output}
		for _, result := range p.Results {
			value := result.Title
			if value == "" {
				value = result.URL
			}
			fields = append(fields, value)
		}
		return fields
	case model.ItemPlan:
		var p model.PlanPayload
		if json.Unmarshal(data, &p) != nil {
			return nil
		}
		if p.Error != "" {
			return []string{p.Error}
		}
		fields := []string{p.FilePath}
		if p.Title != "Plan" && p.Title != "Tasks" {
			fields = append(fields, p.Title)
		}
		for _, step := range p.Steps {
			fields = append(fields, step.Text)
		}
		return fields
	case model.ItemStatusNotice:
		var p model.StatusPayload
		if json.Unmarshal(data, &p) == nil {
			return []string{p.Label, p.Detail}
		}
	case model.ItemError:
		var p model.ErrorPayload
		if json.Unmarshal(data, &p) == nil {
			return []string{p.Message, p.Details}
		}
	case model.ItemHandoff:
		var p model.HandoffPayload
		if json.Unmarshal(data, &p) == nil {
			return []string{chatMarkdownText(p.Summary)}
		}
	case model.ItemSubagent:
		var p model.SubagentPayload
		if json.Unmarshal(data, &p) == nil {
			return []string{p.Name}
		}
	}
	return nil
}
