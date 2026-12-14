package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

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
	rows, err := s.db.QueryContext(ctx, `SELECT i.id,i.kind,i.payload_json FROM items i JOIN turns t ON t.id=i.turn_id WHERE i.thread_id=? AND t.status!='reverted' ORDER BY i.seq_order,i.rowid`, thread)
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

var chatMarkdown = goldmark.New(goldmark.WithExtensions(extension.GFM))

func chatMarkdownText(markdown string) string {
	if !strings.ContainsAny(markdown, "*_`~[]<>&\\#\n") {
		return markdown
	}
	source := []byte(markdown)
	root := chatMarkdown.Parser().Parse(text.NewReader(source))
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
		var p model.ReasoningPayload
		if json.Unmarshal(data, &p) != nil {
			return nil
		}
		if p.Text == "" {
			p.Text = p.Summary
		}
		return []string{chatMarkdownText(p.Text)}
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
