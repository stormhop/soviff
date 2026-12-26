package provider

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
)

type claudeUsage struct {
	Input       int   `json:"input_tokens"`
	Output      int   `json:"output_tokens"`
	Cached      int   `json:"cache_read_input_tokens"`
	Created     int   `json:"cache_creation_input_tokens"`
	TotalTokens int   `json:"total_tokens"`
	ToolUses    int   `json:"tool_uses"`
	DurationMS  int64 `json:"duration_ms"`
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
	Suggestion      string                      `json:"suggestion"`
	SessionID       string                      `json:"session_id"`
	ParentToolUseID string                      `json:"parent_tool_use_id"`
	Result          string                      `json:"result"`
	Errors          []string                    `json:"errors"`
	IsError         bool                        `json:"is_error"`
	Usage           *claudeUsage                `json:"usage"`
	NumTurns        int                         `json:"num_turns"`
	GoalNotMet      bool                        `json:"goal_not_met"`
	Cost            *float64                    `json:"total_cost_usd"`
	ModelUsage      map[string]claudeModelUsage `json:"modelUsage"`
	Message         json.RawMessage             `json:"message"`
	Attempt         int                         `json:"attempt"`
	MaxRetries      int                         `json:"max_retries"`
	ErrorStatus     int                         `json:"error_status"`
	Error           json.RawMessage             `json:"error"`
	TaskID          string                      `json:"task_id"`
	ToolUseID       string                      `json:"tool_use_id"`
	Description     string                      `json:"description"`
	TaskType        string                      `json:"task_type"`
	SubagentType    string                      `json:"subagent_type"`
	IsBackgrounded  *bool                       `json:"is_backgrounded"`
	Status          string                      `json:"status"`
	Summary         string                      `json:"summary"`
	OutputFile      string                      `json:"output_file"`
	LastToolName    string                      `json:"last_tool_name"`
	Patch           json.RawMessage             `json:"patch"`
	UserMessageUUID string                      `json:"user_message_uuid"`
	UserMessageIDs  []string                    `json:"user_message_uuids"`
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
	item      model.Item
	text      strings.Builder
	startedAt time.Time
}

type claudeToolCall struct {
	item       model.Item
	permission claudePermission
	startedAt  time.Time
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
	worked    bool
	planItem  string
}

var reExitCode = regexp.MustCompile(`(?i)(?:^|\n)\s*exit(?:ed with)? code[: ]+(-?\d+)`)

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
	return model.Item{ID: NewID(), TurnID: t.id, Kind: kind, Status: model.ItemInProgress, CreatedAt: time.Now().UTC(), Payload: data}
}

func (t *claudeTurn) started(it model.Item) {
	if t.s.sink != nil {
		t.s.sink.ItemStarted(it)
	}
}

func (t *claudeTurn) completed(it model.Item, status model.ItemStatus) {
	it.Status = status
	it.CompletedAt = time.Now().UTC()
	if t.s.sink != nil {
		t.s.sink.ItemCompleted(it)
	}
}

func (t *claudeTurn) textPayload(kind model.ItemKind, text string, durationMS int64) any {
	if kind == model.ItemReasoning {
		return model.ReasoningPayload{Text: text, DurationMS: durationMS}
	}
	return model.MessagePayload{Text: text, ProviderName: t.s.cfg.ProviderName}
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
	var dur int64
	if !b.startedAt.IsZero() {
		dur = time.Since(b.startedAt).Milliseconds()
	}
	b.item.Payload, _ = json.Marshal(t.textPayload(b.item.Kind, text, dur))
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
		b := &claudeTextBlock{item: t.item(kind, t.textPayload(kind, initial, 0)), startedAt: time.Now().UTC()}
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
	if m.Model == "<synthetic>" && len(content) == 1 && content[0].Type == "text" && t.s.goal.claudeReport(t.s.sink, content[0].Text) {
		t.answered = true
		return
	}
	if m.Model != "" {
		t.model = m.Model
		t.worked = t.worked || m.Model != "<synthetic>"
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
			it := t.item(kind, t.textPayload(kind, text, 0))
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
			t.recordImplicitDecision(call)
			resultText := claudeResultText(b.Content)
			if !b.IsError && t.s.detach(b.ToolUseID, call, resultText) {
				continue
			}
			it := call.item
			dur := time.Since(call.startedAt).Milliseconds()
			status := model.ItemCompleted
			if b.IsError {
				status = model.ItemFailed
			}
			if finished := t.s.finishedTask(b.ToolUseID); finished != nil {
				if finished.output != "" {
					resultText = finished.output
				} else if finished.summary != "" && it.Kind == model.ItemSubagent {
					resultText = finished.summary
				}
			}
			switch it.Kind {
			case model.ItemCommand:
				var cmd model.CommandPayload
				_ = json.Unmarshal(it.Payload, &cmd)
				cmd.Output = resultText
				cmd.DurationMS = dur
				if b.IsError {
					code := 1
					if sub := reExitCode.FindStringSubmatch(resultText); len(sub) == 2 {
						if parsed, err := strconv.Atoi(sub[1]); err == nil {
							code = parsed
						}
					}
					cmd.ExitCode = &code
				} else {
					zero := 0
					cmd.ExitCode = &zero
				}
				it.Payload, _ = json.Marshal(cmd)
			case model.ItemRead:
				var rd model.ReadPayload
				_ = json.Unmarshal(it.Payload, &rd)
				rd.Output = resultText
				rd.DurationMS = dur
				it.Payload, _ = json.Marshal(rd)
			case model.ItemSearch:
				var sr model.SearchPayload
				_ = json.Unmarshal(it.Payload, &sr)
				sr.Output = resultText
				sr.DurationMS = dur
				it.Payload, _ = json.Marshal(sr)
			case model.ItemMCPTool:
				var mcp model.MCPToolPayload
				_ = json.Unmarshal(it.Payload, &mcp)
				mcp.Output = resultText
				mcp.DurationMS = dur
				it.Payload, _ = json.Marshal(mcp)
			case model.ItemWeb:
				var wp model.WebPayload
				_ = json.Unmarshal(it.Payload, &wp)
				wp.Output = resultText
				wp.DurationMS = dur
				wp.Results = extractWebResults(resultText)
				it.Payload, _ = json.Marshal(wp)
			case model.ItemSubagent:
				it.Payload = t.s.closeAgent(b.ToolUseID, it.Payload, resultText, dur, b.IsError)
			case model.ItemPlan:
				if b.IsError {
					it.Payload = rawJSON(model.PlanPayload{Error: resultText})
				} else if t.planItem == "" {
					t.planItem = it.ID
					t.started(it)
				} else {
					it.ID = t.planItem
				}
			case model.ItemFileChange:
				if b.IsError {
					var change model.FileChangePayload
					_ = json.Unmarshal(it.Payload, &change)
					change.Error = resultText
					it.Payload, _ = json.Marshal(change)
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

var reMarkdownLink = regexp.MustCompile(`\[([^\]]+)\]\((https?://[^)\s]+)\)`)

func extractWebResults(text string) []model.WebSearchResult {
	matches := reMarkdownLink.FindAllStringSubmatch(text, 8)
	if len(matches) == 0 {
		return nil
	}
	seen := map[string]bool{}
	var out []model.WebSearchResult
	for _, m := range matches {
		url := strings.TrimSpace(m[2])
		if url == "" || seen[url] {
			continue
		}
		seen[url] = true
		out = append(out, model.WebSearchResult{Title: strings.TrimSpace(m[1]), URL: url})
		if len(out) >= 5 {
			break
		}
	}
	return out
}

func buildEditDiff(oldStr, newStr string) (string, int, int) {
	var b strings.Builder
	added, deleted := 0, 0
	if oldStr != "" {
		for _, line := range strings.Split(oldStr, "\n") {
			b.WriteString("-" + line + "\n")
			deleted++
		}
	}
	if newStr != "" {
		for _, line := range strings.Split(newStr, "\n") {
			b.WriteString("+" + line + "\n")
			added++
		}
	}
	return TruncateText(strings.TrimSuffix(b.String(), "\n")), added, deleted
}

func (t *claudeTurn) startTool(b claudeBlock) {
	if _, ok := t.tools[b.ID]; ok {
		return
	}
	target := permissionTarget(t.s.cfg.Workspace, b.Name, b.Input)
	now := time.Now().UTC()
	var it model.Item
	switch b.Name {
	case "Agent", "Task":
		desc, _ := b.Input["description"].(string)
		prompt, _ := b.Input["prompt"].(string)
		subType, _ := b.Input["subagent_type"].(string)
		name := desc
		if name == "" {
			name = subType
		}
		if name == "" {
			name = b.Name
		}
		background, _ := b.Input["run_in_background"].(bool)
		it = t.item(model.ItemSubagent, model.SubagentPayload{
			ID:         b.ID,
			Tool:       name,
			Name:       name,
			AgentType:  subType,
			GroupID:    t.id,
			Prompt:     TruncateText(prompt),
			Status:     "working",
			Background: background,
			StartedAt:  now.Format(time.RFC3339),
		})
		t.s.openAgent(b.ID, it)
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
		it = t.item(model.ItemPlan, model.PlanPayload{Title: "Tasks", Steps: steps})
	case "Edit", "Write", "Read", "NotebookEdit":
		path := CanonicalWorkspacePath(t.s.cfg.Workspace, target)
		if path == "" {
			path = target
		}
		if b.Name == "Read" {
			it = t.item(model.ItemRead, model.ReadPayload{Path: path})
		} else {
			entry := model.FileChangeEntry{Path: path, Kind: strings.ToLower(b.Name)}
			if b.Name == "Edit" {
				oldStr, _ := b.Input["old_string"].(string)
				newStr, _ := b.Input["new_string"].(string)
				entry.Diff, entry.Added, entry.Deleted = buildEditDiff(oldStr, newStr)
			} else if b.Name == "Write" {
				content, _ := b.Input["content"].(string)
				entry.Diff, entry.Added, entry.Deleted = buildEditDiff("", content)
				entry.Kind = "add"
			} else if b.Name == "NotebookEdit" {
				newSource, _ := b.Input["new_source"].(string)
				entry.Diff, entry.Added, entry.Deleted = buildEditDiff("", newSource)
				entry.Kind = "edit"
			}
			it = t.item(model.ItemFileChange, model.FileChangePayload{Changes: []model.FileChangeEntry{entry}})
		}
	case "Bash":
		background, _ := b.Input["run_in_background"].(bool)
		it = t.item(model.ItemCommand, model.CommandPayload{Command: target, Cwd: t.s.cfg.Workspace, Background: background})
	case "Grep", "Glob":
		pattern, _ := b.Input["pattern"].(string)
		path, _ := b.Input["path"].(string)
		it = t.item(model.ItemSearch, model.SearchPayload{Query: pattern, Path: path})
	case "WebSearch":
		query, _ := b.Input["query"].(string)
		it = t.item(model.ItemWeb, model.WebPayload{Query: query})
	case "WebFetch":
		rawURL, _ := b.Input["url"].(string)
		it = t.item(model.ItemWeb, model.WebPayload{URL: rawURL})
	case "Skill":
		skillName, _ := b.Input["skill"].(string)
		args, _ := b.Input["args"].(string)
		it = t.item(model.ItemMCPTool, model.MCPToolPayload{Server: "Skill", Tool: skillName, Input: args})
	default:
		if !strings.HasPrefix(b.Name, "mcp__") {
			return
		}
		server, tool, _ := strings.Cut(strings.TrimPrefix(b.Name, "mcp__"), "__")
		rawInput, _ := json.MarshalIndent(b.Input, "", "  ")
		it = t.item(model.ItemMCPTool, model.MCPToolPayload{Server: server, Tool: tool, Input: TruncateText(string(rawInput))})
	}
	t.tools[b.ID] = claudeToolCall{item: it, permission: claudePermission{b.Name, target}, startedAt: now}
	if it.Kind != model.ItemPlan {
		t.started(it)
	}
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
		s.sink.ApprovalRequested(model.Approval{
			ID:           NewID(),
			ThreadID:     s.cfg.ThreadID,
			TurnID:       t.id,
			ItemID:       call.item.ID,
			Kind:         "permission_rule",
			Tool:         tool,
			Summary:      "Permission rule matched for " + tool,
			Command:      target,
			Options:      []string{"allow", "deny"},
			AutoDecision: action,
			ResolvedBy:   "rule",
			Status:       "pending",
		})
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
		if f.Event.Type == "message_start" && f.ParentToolUseID == "" && t.s.cfg.ConfirmModel != nil && f.Event.Message.Model != "" && f.Event.Message.Model != "<synthetic>" {
			if err := t.s.cfg.ConfirmModel(f.Event.Message.Model); err != nil {
				return true, err
			}
		}
		t.stream(f)
	case "assistant", "user":
		var message claudeMessage
		if err := json.Unmarshal(f.Message, &message); err != nil {
			return true, fmt.Errorf("invalid Claude %s message: %w", f.Type, err)
		}
		if f.GoalNotMet {
			it := t.item(model.ItemStatusNotice, model.StatusPayload{Kind: "goal", Label: "The goal is not met yet", Detail: claudeGoalReason(message)})
			t.started(it)
			t.completed(it, model.ItemCompleted)
			return false, nil
		}
		if f.Type == "assistant" {
			var value string
			if len(message.Content) > 0 && message.Content[0] == '"' && json.Unmarshal(message.Content, &value) == nil {
				message.Content = rawJSON([]claudeBlock{{Type: "text", Text: value}})
			}
			if claudeLimitNotice(f, message) {
				return false, nil
			}
			if f.ParentToolUseID == "" && t.s.cfg.ConfirmModel != nil && message.Model != "" && message.Model != "<synthetic>" && message.Model != t.model {
				if err := t.s.cfg.ConfirmModel(message.Model); err != nil {
					return true, err
				}
			}
		}
		t.message(message)
	case "error":
		return true, claudeFrameError(f)
	case "system":
		sub := strings.ToLower(f.Subtype)
		if sub == "api_retry" {
			t.s.retries.show(t.s.sink, t.id, f.Attempt, f.MaxRetries, claudeRetryReason(f))
			return false, nil
		}
		if sub == "compact_boundary" {
			it := t.item(model.ItemStatusNotice, model.StatusPayload{Kind: "compacted", Label: "Context compacted"})
			t.started(it)
			t.completed(it, model.ItemCompleted)
			return false, nil
		}
		if strings.Contains(sub, "error") {
			return true, claudeFrameError(f)
		}
	case "result":
		t.updateUsage(f.Usage, f.Cost, f.ModelUsage, t.usage.ContextTokens == 0 && f.NumTurns == 1)
		if f.IsError || strings.Contains(strings.ToLower(f.Subtype), "error") {
			return true, claudeFrameError(f)
		}
		if f.Result != "" && !t.answered {
			it := t.item(model.ItemAssistantMessage, t.textPayload(model.ItemAssistantMessage, f.Result, 0))
			t.started(it)
			t.completed(it, model.ItemCompleted)
		}
		return true, nil
	}
	return false, nil
}

func claudeGoalReason(m claudeMessage) string {
	var content []claudeBlock
	if json.Unmarshal(m.Content, &content) != nil || len(content) == 0 {
		return ""
	}
	text := strings.TrimPrefix(content[0].Text, "Stop hook feedback:\n")
	if _, reason, ok := strings.Cut(text, "]: "); ok && strings.HasPrefix(text, "[") {
		text = reason
	}
	return strings.TrimSpace(text)
}

func claudeLimitNotice(f claudeFrame, m claudeMessage) bool {
	if m.Model != "<synthetic>" && !strings.Contains(string(f.Error), "rate_limit") {
		return false
	}
	var content []claudeBlock
	if json.Unmarshal(m.Content, &content) != nil || len(content) == 0 {
		return false
	}
	for _, b := range content {
		if b.Type != "text" || orchestrator.ClassifyError(errors.New(b.Text), time.Now()).Code != "usage_limit" {
			return false
		}
	}
	return true
}

func claudeRetryReason(f claudeFrame) string {
	var reason string
	if json.Unmarshal(f.Error, &reason) != nil {
		var details struct {
			Message string `json:"message"`
			Type    string `json:"type"`
		}
		if json.Unmarshal(f.Error, &details) == nil {
			reason = details.Message
			if reason == "" {
				reason = details.Type
			}
		}
	}
	reason = strings.ReplaceAll(strings.TrimSpace(reason), "_", " ")
	if f.ErrorStatus > 0 {
		reason = strings.TrimSpace(reason + " (HTTP " + strconv.Itoa(f.ErrorStatus) + ")")
	}
	return reason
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
	for id, call := range t.tools {
		if call.item.Kind == model.ItemPlan {
			continue
		}
		call.item.EndedAs = "interrupted"
		if call.item.Kind == model.ItemSubagent {
			call.item.Payload = t.s.closeAgent(id, call.item.Payload, "", time.Since(call.startedAt).Milliseconds(), true)
		}
		t.completed(call.item, model.ItemFailed)
	}
	t.tools = map[string]claudeToolCall{}
}
