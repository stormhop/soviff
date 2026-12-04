package provider

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type claudeUsage struct {
	Input   int `json:"input_tokens"`
	Output  int `json:"output_tokens"`
	Cached  int `json:"cache_read_input_tokens"`
	Created int `json:"cache_creation_input_tokens"`
}

type claudeModelUsage struct {
	ContextWindow int `json:"contextWindow"`
}

type claudeBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	Thinking  string          `json:"thinking"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     map[string]any  `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	IsError   bool            `json:"is_error"`
	Content   json.RawMessage `json:"content"`
}

type claudeMessage struct {
	ID      string          `json:"id"`
	Model   string          `json:"model"`
	Content json.RawMessage `json:"content"`
	Usage   *claudeUsage    `json:"usage"`
}

type claudeFrame struct {
	RateLimitInfo   json.RawMessage             `json:"rate_limit_info"`
	UUID            string                      `json:"uuid"`
	Type            string                      `json:"type"`
	Subtype         string                      `json:"subtype"`
	SessionID       string                      `json:"session_id"`
	ParentToolUseID string                      `json:"parent_tool_use_id"`
	Result          string                      `json:"result"`
	Errors          []string                    `json:"errors"`
	IsError         bool                        `json:"is_error"`
	Usage           *claudeUsage                `json:"usage"`
	NumTurns        int                         `json:"num_turns"`
	Cost            *float64                    `json:"total_cost_usd"`
	ModelUsage      map[string]claudeModelUsage `json:"modelUsage"`
	Message         json.RawMessage             `json:"message"`
	Event           struct {
		Type    string        `json:"type"`
		Index   int           `json:"index"`
		Message claudeMessage `json:"message"`
		Block   claudeBlock   `json:"content_block"`
		Delta   claudeBlock   `json:"delta"`
		Usage   *claudeUsage  `json:"usage"`
	} `json:"event"`
}

type claudeTextBlock struct {
	item model.Item
	text strings.Builder
}

type claudeToolCall struct {
	item       model.Item
	permission claudePermission
}

type claudeTurn struct {
	s         *claudeSession
	id        string
	messageID string
	model     string
	blocks    map[int]*claudeTextBlock
	streamed  map[string]int
	tools     map[string]claudeToolCall
	usage     model.Usage
	answered  bool
}

func newClaudeTurn(s *claudeSession, id string) *claudeTurn {
	return &claudeTurn{
		s: s, id: id,
		blocks: make(map[int]*claudeTextBlock), streamed: make(map[string]int),
		tools: make(map[string]claudeToolCall),
		usage: model.Usage{ContextWindow: s.lastUsage.ContextWindow},
	}
}

func (t *claudeTurn) item(kind model.ItemKind, payload any) model.Item {
	data, _ := json.Marshal(payload)
	return model.Item{ID: NewID(), TurnID: t.id, Kind: kind, Status: model.ItemInProgress, Payload: data}
}

func (t *claudeTurn) started(it model.Item) {
	if t.s.sink != nil {
		t.s.sink.ItemStarted(it)
	}
}

func (t *claudeTurn) completed(it model.Item, status model.ItemStatus) {
	it.Status = status
	if t.s.sink != nil {
		t.s.sink.ItemCompleted(it)
	}
}

func (t *claudeTurn) textPayload(kind model.ItemKind, text string) any {
	if kind == model.ItemReasoning {
		return model.ReasoningPayload{Text: TruncateText(text)}
	}
	return model.MessagePayload{Text: TruncateText(text), ProviderName: t.s.cfg.ProviderName}
}

func (t *claudeTurn) finishBlock(index int) {
	b := t.blocks[index]
	if b == nil {
		return
	}
	delete(t.blocks, index)
	text := b.text.String()
	if text != "" {
		t.streamed[string(b.item.Kind)+text]++
		if b.item.Kind == model.ItemAssistantMessage {
			t.answered = true
		}
	}
	b.item.Payload, _ = json.Marshal(t.textPayload(b.item.Kind, text))
	t.completed(b.item, model.ItemCompleted)
}

func (t *claudeTurn) stream(f claudeFrame) {
	e := f.Event
	switch e.Type {
	case "message_start":
		for i := range t.blocks {
			t.finishBlock(i)
		}
		t.messageID = e.Message.ID
		t.model = e.Message.Model
		t.streamed = map[string]int{}
		t.updateUsage(e.Message.Usage, nil, nil, true)
	case "message_delta":
		if e.Usage != nil {
			t.usage.OutputTokens = e.Usage.Output
			t.usage.ContextTokens = t.usage.InputTokens + e.Usage.Output
			t.publishUsage()
		}
	case "content_block_start":
		kind := model.ItemAssistantMessage
		initial := e.Block.Text
		switch e.Block.Type {
		case "text":
		case "thinking":
			kind = model.ItemReasoning
			initial = e.Block.Thinking
		default:
			return
		}
		b := &claudeTextBlock{item: t.item(kind, t.textPayload(kind, initial))}
		b.text.WriteString(initial)
		t.blocks[e.Index] = b
		t.started(b.item)
	case "content_block_delta":
		b := t.blocks[e.Index]
		if b == nil {
			return
		}
		delta := e.Delta.Text
		if e.Delta.Type == "thinking_delta" {
			delta = e.Delta.Thinking
		}
		if delta != "" {
			b.text.WriteString(delta)
			if t.s.sink != nil {
				t.s.sink.ItemDelta(t.id, b.item.ID, delta)
			}
		}
	case "content_block_stop":
		t.finishBlock(e.Index)
	}
}

func (t *claudeTurn) message(m claudeMessage) {
	var content []claudeBlock
	if json.Unmarshal(m.Content, &content) != nil {
		return
	}
	if m.Model != "" {
		t.model = m.Model
	}
	t.updateUsage(m.Usage, nil, nil, true)
	for _, b := range content {
		switch b.Type {
		case "text", "thinking":
			text := b.Text
			kind := model.ItemAssistantMessage
			if b.Type == "thinking" {
				text = b.Thinking
				kind = model.ItemReasoning
			}
			if text == "" {
				continue
			}
			if kind == model.ItemAssistantMessage {
				t.answered = true
			}
			key := string(kind) + text
			if m.ID == t.messageID {
				for index, open := range t.blocks {
					if open.item.Kind == kind && open.text.String() == text {
						t.finishBlock(index)
						break
					}
				}
			}
			if t.streamed[key] > 0 && (m.ID == "" || m.ID == t.messageID) {
				t.streamed[key]--
				continue
			}
			it := t.item(kind, t.textPayload(kind, text))
			t.started(it)
			t.completed(it, model.ItemCompleted)
		case "tool_use":
			t.startTool(b)
		case "tool_result":
			call, ok := t.tools[b.ToolUseID]
			if !ok {
				continue
			}
			delete(t.tools, b.ToolUseID)
			it := call.item
			t.recordImplicitDecision(call)
			status := model.ItemCompleted
			if b.IsError {
				status = model.ItemFailed
			}
			if it.Kind == model.ItemCommand {
				var cmd model.CommandPayload
				_ = json.Unmarshal(it.Payload, &cmd)
				cmd.Output = claudeResultText(b.Content)
				it.Payload, _ = json.Marshal(cmd)
			}
			if it.Kind == model.ItemSubagent {
				var payload map[string]any
				if json.Unmarshal(it.Payload, &payload) == nil {
					payload["Result"] = claudeResultText(b.Content)
					it.Payload, _ = json.Marshal(payload)
				}
			}
			t.completed(it, status)
		}
	}
}

func claudeResultText(raw json.RawMessage) string {
	var text string
	if json.Unmarshal(raw, &text) == nil {
		return TruncateText(text)
	}
	var blocks []claudeBlock
	if json.Unmarshal(raw, &blocks) != nil {
		return ""
	}
	var lines []string
	for _, b := range blocks {
		if b.Type == "text" {
			lines = append(lines, b.Text)
		}
	}
	return TruncateText(strings.Join(lines, "\n"))
}

func (t *claudeTurn) startTool(b claudeBlock) {
	if _, ok := t.tools[b.ID]; ok {
		return
	}
	target := permissionTarget(t.s.cfg.Workspace, b.Name, b.Input)
	var it model.Item
	switch b.Name {
	case "Agent", "Task":
		it = t.item(model.ItemSubagent, map[string]any{"Tool": b.Input["description"], "Prompt": b.Input["prompt"]})
	case "TodoWrite":
		data, _ := json.Marshal(b.Input["todos"])
		var todos []struct {
			Content string
			Status  string
		}
		if json.Unmarshal(data, &todos) != nil {
			return
		}
		steps := make([]model.PlanStep, 0, len(todos))
		for _, todo := range todos {
			steps = append(steps, model.PlanStep{Text: todo.Content, Status: todo.Status})
		}
		it = t.item(model.ItemPlan, model.PlanPayload{Title: "Plan", Steps: steps})
	case "Edit", "Write", "Read":
		path := CanonicalWorkspacePath(t.s.cfg.Workspace, target)
		if path == "" {
			return
		}
		if b.Name == "Read" {
			it = t.item(model.ItemRead, model.ReadPayload{Path: path})
		} else {
			it = t.item(model.ItemFileChange, model.FileChangePayload{Changes: []model.FileChangeEntry{{Path: path, Kind: strings.ToLower(b.Name)}}})
		}
	case "Bash":
		it = t.item(model.ItemCommand, model.CommandPayload{Command: target, Cwd: t.s.cfg.Workspace})
	case "Grep", "Glob":
		pattern, _ := b.Input["pattern"].(string)
		path, _ := b.Input["path"].(string)
		it = t.item(model.ItemSearch, model.SearchPayload{Query: pattern, Path: path})
	default:
		if !strings.HasPrefix(b.Name, "mcp__") {
			return
		}
		server, tool, _ := strings.Cut(strings.TrimPrefix(b.Name, "mcp__"), "__")
		it = t.item(model.ItemMCPTool, model.MCPToolPayload{Server: server, Tool: tool})
	}
	t.tools[b.ID] = claudeToolCall{item: it, permission: claudePermission{b.Name, target}}
	t.started(it)
}

func (t *claudeTurn) recordImplicitDecision(call claudeToolCall) {
	s := t.s
	s.mu.Lock()
	observed := s.prompted[call.permission] > 0
	if observed {
		s.prompted[call.permission]--
	}
	s.mu.Unlock()
	if observed || s.cfg.PermissionDecision == nil || s.sink == nil {
		return
	}
	tool, target := call.permission.tool, call.permission.target
	if action := s.cfg.PermissionDecision(tool, target); action == "allow" || action == "deny" {
		s.sink.ApprovalRequested(model.Approval{ID: NewID(), ThreadID: s.cfg.ThreadID, TurnID: t.id, ItemID: call.item.ID, Kind: "permission_rule", Tool: tool, Summary: "Permission rule matched for " + tool, Command: target, Options: []string{"allow", "deny"}, Status: "pending"})
	}
}

func (t *claudeTurn) updateUsage(source *claudeUsage, cost *float64, windows map[string]claudeModelUsage, lastMessage bool) {
	if source == nil && cost == nil && len(windows) == 0 {
		return
	}
	if source != nil {
		t.usage.InputTokens = source.Input + source.Created + source.Cached
		t.usage.OutputTokens = source.Output
		t.usage.CachedTokens = source.Cached
		if lastMessage {
			t.usage.ContextTokens = t.usage.InputTokens + source.Output
		}
	}
	if cost != nil {
		t.usage.CostKnown = true
		t.usage.CostUSD = *cost
	}
	if w, ok := windows[t.model]; ok {
		t.usage.ContextWindow = w.ContextWindow
	} else if len(windows) == 1 {
		for _, w := range windows {
			t.usage.ContextWindow = w.ContextWindow
		}
	}
	t.publishUsage()
}

func (t *claudeTurn) publishUsage() {
	t.s.lastUsage = t.usage
	if t.s.sink != nil {
		t.s.sink.UsageUpdated(t.id, t.usage)
	}
}

func (t *claudeTurn) handle(f claudeFrame) (bool, error) {
	switch f.Type {
	case "rate_limit_event":
		if t.s.cfg.Limits != nil {
			t.s.cfg.Limits(f.RateLimitInfo)
		}
	case "stream_event":
		t.stream(f)
	case "assistant", "user":
		var message claudeMessage
		if err := json.Unmarshal(f.Message, &message); err != nil {
			return true, fmt.Errorf("invalid Claude %s message: %w", f.Type, err)
		}
		t.message(message)
	case "error":
		return true, claudeFrameError(f)
	case "system":
		if strings.Contains(strings.ToLower(f.Subtype), "error") {
			return true, claudeFrameError(f)
		}
	case "result":
		t.updateUsage(f.Usage, f.Cost, f.ModelUsage, t.usage.ContextTokens == 0 && f.NumTurns == 1)
		if f.IsError || strings.Contains(strings.ToLower(f.Subtype), "error") {
			return true, claudeFrameError(f)
		}
		if f.Result != "" && !t.answered {
			it := t.item(model.ItemAssistantMessage, t.textPayload(model.ItemAssistantMessage, f.Result))
			t.started(it)
			t.completed(it, model.ItemCompleted)
		}
		return true, nil
	}
	return false, nil
}

func claudeFrameError(f claudeFrame) error {
	message := strings.Join(f.Errors, "\n")
	if message == "" && len(f.Message) > 0 {
		if json.Unmarshal(f.Message, &message) != nil {
			var details struct {
				Message string `json:"message"`
				Error   string `json:"error"`
			}
			if json.Unmarshal(f.Message, &details) == nil {
				message = details.Message
				if message == "" {
					message = details.Error
				}
			}
		}
	}
	if message == "" {
		message = f.Result
	}
	if message == "" {
		message = "Claude reported " + f.Subtype
	}
	return errors.New(message)
}

func (t *claudeTurn) finishOpenItems() {
	for index := range t.blocks {
		t.finishBlock(index)
	}
	for _, call := range t.tools {
		t.completed(call.item, model.ItemFailed)
	}
}
