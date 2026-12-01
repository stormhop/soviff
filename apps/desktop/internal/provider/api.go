package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type APIAdapter struct {
	kind string
}

func NewAPIAdapter(kind string) *APIAdapter {
	return &APIAdapter{kind: kind}
}

func (a *APIAdapter) ID() string {
	return a.kind
}

func (a *APIAdapter) Capabilities(modelName string) Capabilities {
	return Capabilities{
		Modes:         []string{"plan", "ask", "auto"},
		Effort:        nil,
		Approvals:     true,
		Interrupt:     true,
		Resume:        true,
		StreamText:    true,
		Usage:         true,
		ContextWindow: false,
		Cost:          false,
		Plan:          false,
		Compact:       false,
		Images:        false,
		Rollback:      false,
	}
}

func (a *APIAdapter) Open(ctx context.Context, cfg SessionConfig, sink Sink) (Session, error) {
	return &apiSession{
		kind:      a.kind,
		cfg:       cfg,
		sink:      sink,
		approvals: map[string]chan Decision{},
	}, nil
}

type apiSession struct {
	kind       string
	cfg        SessionConfig
	sink       Sink
	mu         sync.Mutex
	turnCancel context.CancelFunc
	approvals  map[string]chan Decision
	closed     bool
}

type apiToolCall struct {
	id        string
	name      string
	arguments json.RawMessage
}

func rawJSON(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func redactSecret(s, secret string) string {
	if secret == "" {
		return s
	}
	return strings.ReplaceAll(s, secret, "[redacted]")
}

func apiEndpoint(kind, baseURL string) string {
	base := strings.TrimRight(baseURL, "/")
	switch kind {
	case "anthropic":
		return base + "/messages"
	case "openai":
		return base + "/responses"
	default:
		return base + "/chat/completions"
	}
}

func doAPIRequest(ctx context.Context, kind, name, baseURL, key string, body any) (*http.Response, error) {
	payload, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", apiEndpoint(kind, baseURL), bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if kind == "anthropic" {
		req.Header.Set("x-api-key", key)
		req.Header.Set("anthropic-version", "2023-06-01")
	} else if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	client := &http.Client{
		Timeout: 5 * time.Minute,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.New(redactSecret(err.Error(), key))
	}
	if resp.StatusCode >= 300 {
		defer resp.Body.Close()
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
		msg := redactSecret(string(b), key)
		return nil, fmt.Errorf("%s returned HTTP %d: %.1000s", name, resp.StatusCode, msg)
	}
	return resp, nil
}

func (s *apiSession) SendTurn(ctx context.Context, in TurnInput) error {
	turnCtx, cancel := context.WithCancel(ctx)
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		cancel()
		return errors.New("Session is closed")
	}
	s.turnCancel = cancel
	s.mu.Unlock()
	defer func() {
		cancel()
		s.mu.Lock()
		s.turnCancel = nil
		for id, ch := range s.approvals {
			close(ch)
			delete(s.approvals, id)
		}
		s.mu.Unlock()
	}()

	modelName := in.Model
	if modelName == "" {
		modelName = s.cfg.Model
	}
	mode := in.Settings.Mode
	if mode == "" {
		mode = "auto"
	}
	system := "You are a coding agent working in the user's local Git repository. Complete the user's task using the repository file tools. Before editing, read AGENTS.md at the root if present and applicable nested AGENTS.md files; follow their instructions. Preserve existing user changes. Do not add comments or docstrings to code. Never commit or push. Paths must be relative to the repository. You can list, read, edit and create files. You cannot execute commands or delete files; do not claim to have run tests. Use edit_file for existing files, write_file only for new files. Finish with a concise explanation of the changes and validation limits."
	if mode == "plan" {
		system += " PLAN MODE: Do not modify or create any files. Inspect the codebase and return a clear step-by-step plan only."
	}

	var messages []json.RawMessage
	if s.cfg.LoadMessages != nil {
		if loaded, err := s.cfg.LoadMessages(); err == nil {
			messages = loaded
		}
	}
	anthropic := s.kind == "anthropic"
	responses := s.kind == "openai"
	if len(messages) == 0 && !anthropic && !responses {
		messages = append(messages, rawJSON(map[string]any{"role": "system", "content": system}))
	}
	prompt := FormatTurnPrompt(in.Prompt, in.Attachments)
	messages = append(messages, rawJSON(map[string]any{"role": "user", "content": prompt}))
	if err := s.saveMessages(messages); err != nil {
		return err
	}

	var totalUsage model.Usage

	for step := 0; in.MaxToolRounds <= 0 || step < in.MaxToolRounds; step++ {
		if err := turnCtx.Err(); err != nil {
			return err
		}
		body := map[string]any{
			"model":    modelName,
			"messages": messages,
			"tools":    ToolDefinitions(anthropic),
			"stream":   true,
		}
		if responses {
			tools := ToolDefinitions(false)
			for i, tool := range tools {
				fn := tool["function"].(map[string]any)
				fn["type"] = "function"
				fn["strict"] = false
				tools[i] = fn
			}
			body = map[string]any{
				"model":        modelName,
				"instructions": system,
				"input":        messages,
				"tools":        tools,
				"store":        false,
				"stream":       true,
				"include":      []string{"reasoning.encrypted_content"},
			}
		} else if anthropic {
			body["system"] = system
			body["max_tokens"] = 8192
		} else {
			body["stream_options"] = map[string]any{"include_usage": true}
		}

		resp, err := doAPIRequest(turnCtx, s.kind, s.cfg.ProviderName, s.cfg.BaseURL, s.cfg.APIKey, body)
		if err != nil {
			return err
		}

		ct := strings.ToLower(resp.Header.Get("Content-Type"))
		var stepMsgs []json.RawMessage
		var calls []apiToolCall
		var stepUsage model.Usage
		if strings.Contains(ct, "text/event-stream") {
			stepMsgs, calls, stepUsage, err = s.consumeSSE(resp.Body, in.TurnID)
		} else {
			b, readErr := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
			if readErr != nil {
				resp.Body.Close()
				return readErr
			}
			stepMsgs, calls, stepUsage, err = s.consumeJSON(b, in.TurnID)
		}
		resp.Body.Close()
		if err != nil {
			return err
		}

		messages = append(messages, stepMsgs...)
		if stepUsage.InputTokens > 0 || stepUsage.OutputTokens > 0 || stepUsage.CachedTokens > 0 {
			totalUsage.InputTokens += stepUsage.InputTokens
			totalUsage.OutputTokens += stepUsage.OutputTokens
			totalUsage.CachedTokens += stepUsage.CachedTokens
			totalUsage.ContextTokens = stepUsage.InputTokens + stepUsage.OutputTokens
			if s.sink != nil {
				s.sink.UsageUpdated(in.TurnID, totalUsage)
			}
		}

		results := []map[string]any{}
		for _, call := range calls {
			var args struct {
				Path string `json:"path"`
			}
			_ = json.Unmarshal(call.arguments, &args)

			output, declined, toolErr := s.executeTool(turnCtx, in.TurnID, mode, call, args.Path)
			switch call.name {
			case "edit_file", "write_file":
				kind := "update"
				if call.name == "write_file" {
					kind = "add"
				}
				canon := CanonicalWorkspacePath(s.cfg.Workspace, args.Path)
				if declined {
					s.emitCompleted(in.TurnID, model.ItemFileChange, model.ItemDeclined, model.FileChangePayload{
						Changes: []model.FileChangeEntry{{Path: canon, Kind: kind}},
					})
				} else if toolErr == nil {
					s.emitCompleted(in.TurnID, model.ItemFileChange, model.ItemCompleted, model.FileChangePayload{
						Changes: []model.FileChangeEntry{{Path: canon, Kind: kind}},
					})
				} else {
					s.emitCompleted(in.TurnID, model.ItemError, model.ItemFailed, model.ErrorPayload{
						Message: TruncateText("Error: " + toolErr.Error()),
					})
				}
			case "read_file":
				canon := CanonicalWorkspacePath(s.cfg.Workspace, args.Path)
				s.emitCompleted(in.TurnID, model.ItemRead, model.ItemCompleted, model.ReadPayload{
					Path: canon,
				})
			default:
				s.emitCompleted(in.TurnID, model.ItemSearch, model.ItemCompleted, model.SearchPayload{
					Query: call.name,
					Path:  args.Path,
				})
			}

			if toolErr != nil {
				output = "Error: " + toolErr.Error()
			}
			if anthropic {
				results = append(results, map[string]any{
					"type":        "tool_result",
					"tool_use_id": call.id,
					"content":     output,
					"is_error":    toolErr != nil,
				})
			} else if responses {
				messages = append(messages, rawJSON(map[string]any{
					"type":    "function_call_output",
					"call_id": call.id,
					"output":  output,
				}))
			} else {
				messages = append(messages, rawJSON(map[string]any{
					"role":         "tool",
					"tool_call_id": call.id,
					"content":      output,
				}))
			}
		}
		if len(results) > 0 {
			messages = append(messages, rawJSON(map[string]any{"role": "user", "content": results}))
		}
		if err := s.saveMessages(messages); err != nil {
			return err
		}
		if len(calls) == 0 {
			return nil
		}
	}
	return errors.New("Reached the step limit. Review the changes and continue the thread if needed")
}

func (s *apiSession) executeTool(ctx context.Context, turnID, mode string, call apiToolCall, rawPath string) (string, bool, error) {
	if err := ctx.Err(); err != nil {
		return "", false, err
	}
	isWrite := call.name == "edit_file" || call.name == "write_file"
	action := s.permissionDecision(call.name, rawPath)
	if action == "allow" || action == "deny" {
		decision, err := s.requestApproval(ctx, turnID, call.name, rawPath)
		if err != nil {
			return "", false, err
		}
		if decision.Action == "deny" {
			return "", true, errors.New("Permission settings denied this tool")
		}
	}
	if isWrite {
		if mode == "plan" {
			return "", true, errors.New("Plan mode does not allow modifying files")
		}
		if (mode == "ask" || action == "ask") && action != "allow" {
			decision, err := s.requestApproval(ctx, turnID, call.name, rawPath)
			if err != nil {
				return "", false, err
			}
			if decision.Action == "deny" {
				return "", true, errors.New("User declined this edit")
			}
		}
	}
	if action == "ask" && !isWrite {
		decision, err := s.requestApproval(ctx, turnID, call.name, rawPath)
		if err != nil {
			return "", false, err
		}
		if decision.Action == "deny" {
			return "", true, errors.New("User declined this tool")
		}
	}
	out, err := RunTool(s.cfg.Workspace, call.name, call.arguments, ToolCallbacks{
		GitDiff:   s.cfg.GitDiff,
		ListFiles: s.cfg.ListFiles,
	})
	return out, false, err
}

func (s *apiSession) requestApproval(ctx context.Context, turnID, toolName, rawPath string) (Decision, error) {
	id := NewID()
	ch := make(chan Decision, 1)
	s.mu.Lock()
	s.approvals[id] = ch
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.approvals, id)
		s.mu.Unlock()
	}()

	canon := CanonicalWorkspacePath(s.cfg.Workspace, rawPath)
	displayPath := canon
	if displayPath == "" {
		displayPath = rawPath
	}
	summary := fmt.Sprintf("Allow %s on %s", toolName, displayPath)
	if s.sink != nil {
		s.sink.ApprovalRequested(model.Approval{
			ID:       id,
			ThreadID: s.cfg.ThreadID,
			TurnID:   turnID,
			Kind:     "file_change",
			Tool:     toolName,
			Summary:  summary,
			Paths:    []string{displayPath},
			Options:  []string{"allow", "deny", "always"},
			Status:   "pending",
		})
	}
	select {
	case d, ok := <-ch:
		if !ok {
			return Decision{Action: "deny"}, context.Canceled
		}
		return d, nil
	case <-ctx.Done():
		return Decision{Action: "deny"}, ctx.Err()
	}
}

func (s *apiSession) permissionDecision(tool, target string) string {
	if s.cfg.PermissionDecision != nil {
		return s.cfg.PermissionDecision(tool, target)
	}
	return s.cfg.Permissions.Decision(s.cfg.ProviderID, tool, target, s.cfg.Workspace)
}

func (s *apiSession) saveMessages(messages []json.RawMessage) error {
	if len(messages) > 60 {
		messages = messages[len(messages)-60:]
	}
	if s.cfg.SaveMessages == nil {
		return nil
	}
	return s.cfg.SaveMessages(messages)
}

func (s *apiSession) emitCompleted(turnID string, kind model.ItemKind, status model.ItemStatus, payload any) {
	if s.sink == nil {
		return
	}
	id := NewID()
	b, _ := json.Marshal(payload)
	it := model.Item{
		ID:      id,
		TurnID:  turnID,
		Kind:    kind,
		Status:  status,
		Payload: b,
	}
	s.sink.ItemStarted(it)
	s.sink.ItemCompleted(it)
}

func (s *apiSession) startAssistantItem(turnID string) string {
	id := NewID()
	if s.sink != nil {
		b, _ := json.Marshal(model.MessagePayload{Text: "", ProviderName: s.cfg.ProviderName})
		s.sink.ItemStarted(model.Item{
			ID:      id,
			TurnID:  turnID,
			Kind:    model.ItemAssistantMessage,
			Status:  model.ItemInProgress,
			Payload: b,
		})
	}
	return id
}

func (s *apiSession) completeAssistantItem(turnID, id, text string) {
	if s.sink == nil {
		return
	}
	b, _ := json.Marshal(model.MessagePayload{Text: TruncateText(text), ProviderName: s.cfg.ProviderName})
	s.sink.ItemCompleted(model.Item{
		ID:      id,
		TurnID:  turnID,
		Kind:    model.ItemAssistantMessage,
		Status:  model.ItemCompleted,
		Payload: b,
	})
}

func (s *apiSession) consumeJSON(b []byte, turnID string) ([]json.RawMessage, []apiToolCall, model.Usage, error) {
	var msgs []json.RawMessage
	var calls []apiToolCall
	var usage model.Usage

	switch s.kind {
	case "anthropic":
		var resp struct {
			Content []struct {
				Type  string          `json:"type"`
				Text  string          `json:"text"`
				ID    string          `json:"id"`
				Name  string          `json:"name"`
				Input json.RawMessage `json:"input"`
			} `json:"content"`
			StopReason string `json:"stop_reason"`
			Usage      struct {
				InputTokens          int `json:"input_tokens"`
				OutputTokens         int `json:"output_tokens"`
				CacheReadInputTokens int `json:"cache_read_input_tokens"`
			} `json:"usage"`
		}
		if err := json.Unmarshal(b, &resp); err != nil {
			return nil, nil, usage, err
		}
		if resp.StopReason == "max_tokens" {
			return nil, nil, usage, errors.New("Model reached its output limit; retry with a smaller task")
		}
		if len(resp.Content) == 0 {
			return nil, nil, usage, errors.New("API returned no content")
		}
		usage.InputTokens = resp.Usage.InputTokens
		usage.OutputTokens = resp.Usage.OutputTokens
		usage.CachedTokens = resp.Usage.CacheReadInputTokens
		var raw struct {
			Content json.RawMessage `json:"content"`
		}
		_ = json.Unmarshal(b, &raw)
		msgs = append(msgs, rawJSON(map[string]any{"role": "assistant", "content": raw.Content}))
		for _, block := range resp.Content {
			if block.Type == "text" && block.Text != "" {
				s.emitCompleted(turnID, model.ItemAssistantMessage, model.ItemCompleted, model.MessagePayload{
					Text:         TruncateText(block.Text),
					ProviderName: s.cfg.ProviderName,
				})
			}
			if block.Type == "tool_use" {
				calls = append(calls, apiToolCall{id: block.ID, name: block.Name, arguments: block.Input})
			}
		}

	case "openai":
		var resp struct {
			Status string            `json:"status"`
			Output []json.RawMessage `json:"output"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
			Usage struct {
				InputTokens        int `json:"input_tokens"`
				OutputTokens       int `json:"output_tokens"`
				InputTokensDetails struct {
					CachedTokens int `json:"cached_tokens"`
				} `json:"input_tokens_details"`
			} `json:"usage"`
		}
		if err := json.Unmarshal(b, &resp); err != nil {
			return nil, nil, usage, err
		}
		if resp.Error != nil {
			return nil, nil, usage, errors.New(redactSecret(resp.Error.Message, s.cfg.APIKey))
		}
		if resp.Status != "completed" {
			return nil, nil, usage, fmt.Errorf("OpenAI response %s; retry with a smaller task", resp.Status)
		}
		if len(resp.Output) == 0 {
			return nil, nil, usage, errors.New("OpenAI returned no output")
		}
		usage.InputTokens = resp.Usage.InputTokens
		usage.OutputTokens = resp.Usage.OutputTokens
		usage.CachedTokens = resp.Usage.InputTokensDetails.CachedTokens
		for _, raw := range resp.Output {
			var item struct {
				Type      string `json:"type"`
				CallID    string `json:"call_id"`
				Name      string `json:"name"`
				Arguments string `json:"arguments"`
				Content   []struct {
					Type    string `json:"type"`
					Text    string `json:"text"`
					Refusal string `json:"refusal"`
				} `json:"content"`
			}
			if err := json.Unmarshal(raw, &item); err != nil {
				return nil, nil, usage, err
			}
			msgs = append(msgs, raw)
			if item.Type == "function_call" {
				calls = append(calls, apiToolCall{id: item.CallID, name: item.Name, arguments: json.RawMessage(item.Arguments)})
			}
			for _, c := range item.Content {
				if c.Type == "output_text" && c.Text != "" {
					s.emitCompleted(turnID, model.ItemAssistantMessage, model.ItemCompleted, model.MessagePayload{
						Text:         TruncateText(c.Text),
						ProviderName: s.cfg.ProviderName,
					})
				}
				if c.Type == "refusal" {
					return nil, nil, usage, errors.New(c.Refusal)
				}
			}
		}

	default:
		var resp struct {
			Choices []struct {
				Message      json.RawMessage `json:"message"`
				FinishReason string          `json:"finish_reason"`
			} `json:"choices"`
			Usage struct {
				PromptTokens        int `json:"prompt_tokens"`
				CompletionTokens    int `json:"completion_tokens"`
				PromptTokensDetails struct {
					CachedTokens int `json:"cached_tokens"`
				} `json:"prompt_tokens_details"`
			} `json:"usage"`
		}
		if err := json.Unmarshal(b, &resp); err != nil {
			return nil, nil, usage, err
		}
		if len(resp.Choices) == 0 {
			return nil, nil, usage, errors.New("API returned no choices")
		}
		if resp.Choices[0].FinishReason == "length" {
			return nil, nil, usage, errors.New("Model reached its output limit; retry with a smaller task")
		}
		usage.InputTokens = resp.Usage.PromptTokens
		usage.OutputTokens = resp.Usage.CompletionTokens
		usage.CachedTokens = resp.Usage.PromptTokensDetails.CachedTokens
		var msg struct {
			Content   string `json:"content"`
			Refusal   string `json:"refusal"`
			ToolCalls []struct {
				ID       string `json:"id"`
				Function struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		}
		if err := json.Unmarshal(resp.Choices[0].Message, &msg); err != nil {
			return nil, nil, usage, err
		}
		if msg.Refusal != "" {
			return nil, nil, usage, errors.New(msg.Refusal)
		}
		msgs = append(msgs, resp.Choices[0].Message)
		if msg.Content != "" {
			s.emitCompleted(turnID, model.ItemAssistantMessage, model.ItemCompleted, model.MessagePayload{
				Text:         TruncateText(msg.Content),
				ProviderName: s.cfg.ProviderName,
			})
		}
		for _, c := range msg.ToolCalls {
			calls = append(calls, apiToolCall{id: c.ID, name: c.Function.Name, arguments: json.RawMessage(c.Function.Arguments)})
		}
	}
	return msgs, calls, usage, nil
}

func (s *apiSession) consumeSSE(r io.Reader, turnID string) ([]json.RawMessage, []apiToolCall, model.Usage, error) {
	switch s.kind {
	case "anthropic":
		return s.consumeAnthropicSSE(r, turnID)
	case "openai":
		return s.consumeOpenAIResponsesSSE(r, turnID)
	default:
		return s.consumeChatCompletionsSSE(r, turnID)
	}
}

func readSSEEvents(r io.Reader, handle func(eventName, data string) error) error {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	eventName := ""
	var dataLines []string
	flush := func() error {
		if len(dataLines) == 0 {
			eventName = ""
			return nil
		}
		data := strings.Join(dataLines, "\n")
		ev := eventName
		eventName = ""
		dataLines = dataLines[:0]
		return handle(ev, data)
	}
	for scanner.Scan() {
		line := strings.TrimRight(scanner.Text(), "\r")
		if line == "" {
			if err := flush(); err != nil {
				return err
			}
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		if strings.HasPrefix(line, "event:") {
			eventName = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		} else if strings.HasPrefix(line, "data:") {
			dataLines = append(dataLines, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	return flush()
}

func (s *apiSession) consumeAnthropicSSE(r io.Reader, turnID string) ([]json.RawMessage, []apiToolCall, model.Usage, error) {
	type blockAcc struct {
		kind     string
		itemID   string
		text     strings.Builder
		toolID   string
		toolName string
		inputBuf strings.Builder
	}
	blocks := map[int]*blockAcc{}
	var order []int
	var usage model.Usage
	stopReason := ""

	err := readSSEEvents(r, func(eventName, data string) error {
		if data == "" || data == "[DONE]" {
			return nil
		}
		var ev struct {
			Type    string `json:"type"`
			Index   int    `json:"index"`
			Message struct {
				Usage struct {
					InputTokens          int `json:"input_tokens"`
					CacheReadInputTokens int `json:"cache_read_input_tokens"`
				} `json:"usage"`
			} `json:"message"`
			ContentBlock struct {
				Type string `json:"type"`
				ID   string `json:"id"`
				Name string `json:"name"`
				Text string `json:"text"`
			} `json:"content_block"`
			Delta struct {
				Type        string `json:"type"`
				Text        string `json:"text"`
				PartialJSON string `json:"partial_json"`
				StopReason  string `json:"stop_reason"`
			} `json:"delta"`
			Usage struct {
				OutputTokens int `json:"output_tokens"`
			} `json:"usage"`
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal([]byte(data), &ev) != nil {
			return nil
		}
		evType := ev.Type
		if evType == "" {
			evType = eventName
		}
		switch evType {
		case "error":
			if ev.Error != nil {
				return errors.New(redactSecret(ev.Error.Message, s.cfg.APIKey))
			}
			return errors.New("Anthropic stream error")
		case "message_start":
			usage.InputTokens = ev.Message.Usage.InputTokens
			usage.CachedTokens = ev.Message.Usage.CacheReadInputTokens
		case "content_block_start":
			b := &blockAcc{
				kind:     ev.ContentBlock.Type,
				toolID:   ev.ContentBlock.ID,
				toolName: ev.ContentBlock.Name,
			}
			if b.kind == "text" {
				b.itemID = s.startAssistantItem(turnID)
				if ev.ContentBlock.Text != "" {
					b.text.WriteString(ev.ContentBlock.Text)
					if s.sink != nil {
						s.sink.ItemDelta(turnID, b.itemID, ev.ContentBlock.Text)
					}
				}
			}
			blocks[ev.Index] = b
			order = append(order, ev.Index)
		case "content_block_delta":
			b := blocks[ev.Index]
			if b == nil {
				return nil
			}
			if ev.Delta.Type == "text_delta" && ev.Delta.Text != "" {
				b.text.WriteString(ev.Delta.Text)
				if s.sink != nil && b.itemID != "" {
					s.sink.ItemDelta(turnID, b.itemID, ev.Delta.Text)
				}
			} else if ev.Delta.Type == "input_json_delta" {
				b.inputBuf.WriteString(ev.Delta.PartialJSON)
			}
		case "content_block_stop":
			b := blocks[ev.Index]
			if b != nil && b.kind == "text" && b.itemID != "" {
				s.completeAssistantItem(turnID, b.itemID, b.text.String())
			}
		case "message_delta":
			if ev.Delta.StopReason != "" {
				stopReason = ev.Delta.StopReason
			}
			if ev.Usage.OutputTokens > 0 {
				usage.OutputTokens = ev.Usage.OutputTokens
			}
		}
		return nil
	})
	if err != nil {
		return nil, nil, usage, err
	}
	if stopReason == "max_tokens" {
		return nil, nil, usage, errors.New("Model reached its output limit; retry with a smaller task")
	}
	sort.Ints(order)
	content := make([]map[string]any, 0, len(order))
	var calls []apiToolCall
	for _, idx := range order {
		b := blocks[idx]
		if b.kind == "text" {
			content = append(content, map[string]any{"type": "text", "text": b.text.String()})
		} else if b.kind == "tool_use" {
			rawInput := json.RawMessage(strings.TrimSpace(b.inputBuf.String()))
			if len(rawInput) == 0 {
				rawInput = json.RawMessage("{}")
			}
			var parsed any
			_ = json.Unmarshal(rawInput, &parsed)
			if parsed == nil {
				parsed = map[string]any{}
			}
			content = append(content, map[string]any{
				"type":  "tool_use",
				"id":    b.toolID,
				"name":  b.toolName,
				"input": parsed,
			})
			calls = append(calls, apiToolCall{id: b.toolID, name: b.toolName, arguments: rawInput})
		}
	}
	if len(content) == 0 {
		return nil, nil, usage, errors.New("API returned no content")
	}
	msgs := []json.RawMessage{rawJSON(map[string]any{"role": "assistant", "content": content})}
	return msgs, calls, usage, nil
}

func (s *apiSession) consumeOpenAIResponsesSSE(r io.Reader, turnID string) ([]json.RawMessage, []apiToolCall, model.Usage, error) {
	var msgs []json.RawMessage
	var calls []apiToolCall
	var usage model.Usage
	var textItemID string
	var textBuf strings.Builder
	completedFromEvent := false

	err := readSSEEvents(r, func(eventName, data string) error {
		if data == "" || data == "[DONE]" {
			return nil
		}
		var ev struct {
			Type     string          `json:"type"`
			Delta    string          `json:"delta"`
			Item     json.RawMessage `json:"item"`
			Response struct {
				Status string            `json:"status"`
				Output []json.RawMessage `json:"output"`
				Error  *struct {
					Message string `json:"message"`
				} `json:"error"`
				Usage struct {
					InputTokens        int `json:"input_tokens"`
					OutputTokens       int `json:"output_tokens"`
					InputTokensDetails struct {
						CachedTokens int `json:"cached_tokens"`
					} `json:"input_tokens_details"`
				} `json:"usage"`
			} `json:"response"`
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal([]byte(data), &ev) != nil {
			return nil
		}
		evType := ev.Type
		if evType == "" {
			evType = eventName
		}
		switch evType {
		case "error":
			if ev.Error != nil {
				return errors.New(redactSecret(ev.Error.Message, s.cfg.APIKey))
			}
			return errors.New("OpenAI stream error")
		case "response.failed":
			if ev.Response.Error != nil {
				return errors.New(redactSecret(ev.Response.Error.Message, s.cfg.APIKey))
			}
			return errors.New("OpenAI response failed")
		case "response.output_text.delta":
			if ev.Delta != "" {
				if textItemID == "" {
					textItemID = s.startAssistantItem(turnID)
				}
				textBuf.WriteString(ev.Delta)
				if s.sink != nil {
					s.sink.ItemDelta(turnID, textItemID, ev.Delta)
				}
			}
		case "response.output_item.done":
			if len(ev.Item) > 0 {
				msgs = append(msgs, ev.Item)
				var item struct {
					Type      string `json:"type"`
					CallID    string `json:"call_id"`
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
					Content   []struct {
						Type    string `json:"type"`
						Text    string `json:"text"`
						Refusal string `json:"refusal"`
					} `json:"content"`
				}
				if json.Unmarshal(ev.Item, &item) == nil {
					if item.Type == "function_call" {
						calls = append(calls, apiToolCall{id: item.CallID, name: item.Name, arguments: json.RawMessage(item.Arguments)})
					}
					for _, c := range item.Content {
						if c.Type == "refusal" {
							return errors.New(c.Refusal)
						}
						if c.Type == "output_text" && c.Text != "" {
							if textItemID != "" {
								s.completeAssistantItem(turnID, textItemID, c.Text)
								textItemID = ""
								textBuf.Reset()
							} else {
								s.emitCompleted(turnID, model.ItemAssistantMessage, model.ItemCompleted, model.MessagePayload{
									Text:         TruncateText(c.Text),
									ProviderName: s.cfg.ProviderName,
								})
							}
						}
					}
				}
			}
		case "response.completed":
			completedFromEvent = true
			usage.InputTokens = ev.Response.Usage.InputTokens
			usage.OutputTokens = ev.Response.Usage.OutputTokens
			usage.CachedTokens = ev.Response.Usage.InputTokensDetails.CachedTokens
			if len(msgs) == 0 && len(ev.Response.Output) > 0 {
				for _, raw := range ev.Response.Output {
					msgs = append(msgs, raw)
					var item struct {
						Type      string `json:"type"`
						CallID    string `json:"call_id"`
						Name      string `json:"name"`
						Arguments string `json:"arguments"`
						Content   []struct {
							Type    string `json:"type"`
							Text    string `json:"text"`
							Refusal string `json:"refusal"`
						} `json:"content"`
					}
					if json.Unmarshal(raw, &item) == nil {
						if item.Type == "function_call" {
							calls = append(calls, apiToolCall{id: item.CallID, name: item.Name, arguments: json.RawMessage(item.Arguments)})
						}
						for _, c := range item.Content {
							if c.Type == "output_text" && c.Text != "" {
								if textItemID != "" {
									s.completeAssistantItem(turnID, textItemID, c.Text)
									textItemID = ""
									textBuf.Reset()
								} else {
									s.emitCompleted(turnID, model.ItemAssistantMessage, model.ItemCompleted, model.MessagePayload{
										Text:         TruncateText(c.Text),
										ProviderName: s.cfg.ProviderName,
									})
								}
							}
						}
					}
				}
			}
		}
		return nil
	})
	if err != nil {
		return nil, nil, usage, err
	}
	if textItemID != "" {
		s.completeAssistantItem(turnID, textItemID, textBuf.String())
		if len(msgs) == 0 {
			msgs = append(msgs, rawJSON(map[string]any{
				"type": "message",
				"role": "assistant",
				"content": []any{
					map[string]any{"type": "output_text", "text": textBuf.String()},
				},
			}))
		}
	}
	if !completedFromEvent && len(msgs) == 0 && len(calls) == 0 {
		return nil, nil, usage, errors.New("OpenAI stream ended without output")
	}
	return msgs, calls, usage, nil
}

func (s *apiSession) consumeChatCompletionsSSE(r io.Reader, turnID string) ([]json.RawMessage, []apiToolCall, model.Usage, error) {
	type toolAcc struct {
		id   string
		name string
		args strings.Builder
	}
	toolMap := map[int]*toolAcc{}
	var textItemID string
	var textBuf strings.Builder
	var usage model.Usage
	finishReason := ""

	err := readSSEEvents(r, func(_ string, data string) error {
		if data == "" || data == "[DONE]" {
			return nil
		}
		var chunk struct {
			Choices []struct {
				FinishReason string `json:"finish_reason"`
				Delta        struct {
					Content   string `json:"content"`
					Refusal   string `json:"refusal"`
					ToolCalls []struct {
						Index    int    `json:"index"`
						ID       string `json:"id"`
						Function struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
				} `json:"delta"`
			} `json:"choices"`
			Usage *struct {
				PromptTokens        int `json:"prompt_tokens"`
				CompletionTokens    int `json:"completion_tokens"`
				PromptTokensDetails struct {
					CachedTokens int `json:"cached_tokens"`
				} `json:"prompt_tokens_details"`
			} `json:"usage"`
		}
		if json.Unmarshal([]byte(data), &chunk) != nil {
			return nil
		}
		if chunk.Usage != nil {
			usage.InputTokens = chunk.Usage.PromptTokens
			usage.OutputTokens = chunk.Usage.CompletionTokens
			usage.CachedTokens = chunk.Usage.PromptTokensDetails.CachedTokens
		}
		if len(chunk.Choices) == 0 {
			return nil
		}
		ch := chunk.Choices[0]
		if ch.FinishReason != "" {
			finishReason = ch.FinishReason
		}
		if ch.Delta.Refusal != "" {
			return errors.New(ch.Delta.Refusal)
		}
		if ch.Delta.Content != "" {
			if textItemID == "" {
				textItemID = s.startAssistantItem(turnID)
			}
			textBuf.WriteString(ch.Delta.Content)
			if s.sink != nil {
				s.sink.ItemDelta(turnID, textItemID, ch.Delta.Content)
			}
		}
		for _, tc := range ch.Delta.ToolCalls {
			acc := toolMap[tc.Index]
			if acc == nil {
				acc = &toolAcc{}
				toolMap[tc.Index] = acc
			}
			if tc.ID != "" {
				acc.id = tc.ID
			}
			if tc.Function.Name != "" {
				acc.name = tc.Function.Name
			}
			if tc.Function.Arguments != "" {
				acc.args.WriteString(tc.Function.Arguments)
			}
		}
		return nil
	})
	if err != nil {
		return nil, nil, usage, err
	}
	if finishReason == "length" {
		return nil, nil, usage, errors.New("Model reached its output limit; retry with a smaller task")
	}
	if textItemID != "" {
		s.completeAssistantItem(turnID, textItemID, textBuf.String())
	}
	indices := make([]int, 0, len(toolMap))
	for idx := range toolMap {
		indices = append(indices, idx)
	}
	sort.Ints(indices)

	var calls []apiToolCall
	var rawToolCalls []map[string]any
	for _, idx := range indices {
		acc := toolMap[idx]
		argsStr := acc.args.String()
		if argsStr == "" {
			argsStr = "{}"
		}
		calls = append(calls, apiToolCall{id: acc.id, name: acc.name, arguments: json.RawMessage(argsStr)})
		rawToolCalls = append(rawToolCalls, map[string]any{
			"id":   acc.id,
			"type": "function",
			"function": map[string]any{
				"name":      acc.name,
				"arguments": argsStr,
			},
		})
	}
	assistantMsg := map[string]any{"role": "assistant", "content": textBuf.String()}
	if len(rawToolCalls) > 0 {
		assistantMsg["tool_calls"] = rawToolCalls
	}
	return []json.RawMessage{rawJSON(assistantMsg)}, calls, usage, nil
}

func (s *apiSession) Interrupt() error {
	s.mu.Lock()
	cancel := s.turnCancel
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	return nil
}

func (s *apiSession) RespondApproval(requestID string, d Decision) error {
	s.mu.Lock()
	ch, ok := s.approvals[requestID]
	s.mu.Unlock()
	if !ok {
		return errors.New("Approval request is no longer pending")
	}
	select {
	case ch <- d:
	default:
	}
	if s.sink != nil {
		s.sink.ApprovalResolved(requestID, d.Action)
	}
	return nil
}

func (s *apiSession) Compact() error {
	return ErrUnsupported
}

func (s *apiSession) Close() error {
	s.mu.Lock()
	s.closed = true
	cancel := s.turnCancel
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	return nil
}
