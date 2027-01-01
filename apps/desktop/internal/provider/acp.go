package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/url"
	"os/exec"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	acp "github.com/coder/acp-go-sdk"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
)

type ACPAdapter struct{}

func (ACPAdapter) ID() string { return "acp" }
func (ACPAdapter) Capabilities(string) Capabilities {
	return Capabilities{Modes: []string{"ask"}, Approvals: true, Interrupt: true, StreamText: true, Usage: true, ContextWindow: true, Resume: true, Images: true}
}

type acpSession struct {
	cfg         SessionConfig
	sink        Sink
	cmd         *exec.Cmd
	stdin       io.WriteCloser
	conn        *acp.ClientSideConnection
	info        acp.InitializeResponse
	id          acp.SessionId
	options     []acp.SessionConfigOption
	modelOption acp.SessionConfigId
	goal        promptGoal
	introduced  bool
	replay      bool

	mu          sync.Mutex
	turn        string
	item        model.Item
	text        strings.Builder
	answer      strings.Builder
	held        bool
	limitNotice string
	tools       map[acp.ToolCallId]*acpTool
	planItem    string
	permissions map[string]chan string
	turnDone    chan struct{}
	usage       model.Usage
	closeOnce   sync.Once
	retries     retryNotice
	stderrMu    sync.Mutex
	stderr      bytes.Buffer
}

func startACP(ctx context.Context, cfg SessionConfig, sink Sink) (*acpSession, error) {
	cmd := Command(cfg.Binary, cfg.Args...)
	cmd.Dir, cmd.Env = cfg.Workspace, cfg.Env
	setProcessGroup(cmd)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		stdin.Close()
		return nil, err
	}
	s := &acpSession{cfg: cfg, sink: sink, cmd: cmd, stdin: stdin}
	cmd.Stderr = &boundedStderr{buf: &s.stderr, mu: &s.stderrMu, max: 16000}
	if err := startAgentProcess(cmd); err != nil {
		stdin.Close()
		stdout.Close()
		return nil, err
	}
	s.conn = acp.NewClientSideConnection(s, stdin, stdout)
	s.info, err = s.conn.Initialize(ctx, acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber, ClientInfo: &acp.Implementation{Name: "soviff", Version: "1"}})
	if err != nil || s.info.ProtocolVersion != acp.ProtocolVersionNumber {
		s.Close()
		if err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("unsupported ACP protocol version %d", s.info.ProtocolVersion)
	}
	return s, nil
}

func (ACPAdapter) Open(parent context.Context, cfg SessionConfig, sink Sink) (Session, error) {
	ctx, cancel := context.WithTimeout(parent, 30*time.Second)
	defer cancel()
	s, err := startACP(ctx, cfg, sink)
	if err != nil {
		return nil, normalizeACPAuthError(err)
	}
	if cfg.AuthMethod != "" {
		if err := s.authenticateConfiguredMethod(ctx, cfg.AuthMethod); err != nil {
			s.Close()
			return nil, normalizeACPAuthError(err)
		}
	}
	servers := []acp.McpServer{}
	for _, entry := range cfg.MCPServers {
		if !entry.Enabled {
			continue
		}
		switch entry.NormalizedTransport() {
		case "http":
			if !s.info.AgentCapabilities.McpCapabilities.Http {
				continue
			}
			headers := make([]acp.HttpHeader, 0, len(entry.Headers))
			for name, value := range entry.Headers {
				headers = append(headers, acp.HttpHeader{Name: name, Value: value})
			}
			servers = append(servers, acp.McpServer{Http: &acp.McpServerHttpInline{
				Type:    "http",
				Name:    entry.Name,
				Url:     entry.URL,
				Headers: headers,
			}})
		case "sse":
			if !s.info.AgentCapabilities.McpCapabilities.Sse {
				continue
			}
			headers := make([]acp.HttpHeader, 0, len(entry.Headers))
			for name, value := range entry.Headers {
				headers = append(headers, acp.HttpHeader{Name: name, Value: value})
			}
			servers = append(servers, acp.McpServer{Sse: &acp.McpServerSseInline{
				Type:    "sse",
				Name:    entry.Name,
				Url:     entry.URL,
				Headers: headers,
			}})
		default:
			server := acp.McpServerStdio{Name: entry.Name, Command: entry.Command, Args: append([]string{}, entry.Args...), Env: []acp.EnvVariable{}}
			for name, value := range entry.Env {
				server.Env = append(server.Env, acp.EnvVariable{Name: name, Value: value})
			}
			servers = append(servers, acp.McpServer{Stdio: &server})
		}
	}
	var folders []string
	if s.info.AgentCapabilities.SessionCapabilities.AdditionalDirectories != nil {
		folders = cfg.outsideFolders()
	}
	var options []acp.SessionConfigOption
	loaded := false
	if cfg.RemoteID != "" && s.info.AgentCapabilities.LoadSession {
		id := acp.SessionId(cfg.RemoteID)
		res, loadErr := s.conn.LoadSession(ctx, acp.LoadSessionRequest{SessionId: id, Cwd: cfg.Workspace, McpServers: servers, AdditionalDirectories: folders})
		if loadErr != nil && !canReplayACPSession(cfg, loadErr) {
			s.Close()
			return nil, normalizeACPAuthError(loadErr)
		}
		if loadErr == nil {
			s.id, options, loaded = id, res.ConfigOptions, true
		}
	}
	if !loaded {
		res, newErr := s.conn.NewSession(ctx, acp.NewSessionRequest{Cwd: cfg.Workspace, McpServers: servers, AdditionalDirectories: folders})
		if newErr != nil {
			s.Close()
			return nil, normalizeACPAuthError(newErr)
		}
		s.id, options = res.SessionId, res.ConfigOptions
		s.replay = cfg.RemoteID != ""
	}
	s.options = options
	if opt := acpModelOption(options); opt != nil {
		s.modelOption = opt.Id
	}
	sink.RemoteID(string(s.id))
	return s, nil
}

func (s *acpSession) authenticateConfiguredMethod(ctx context.Context, method string) error {
	for _, candidate := range s.info.AuthMethods {
		if candidate.Agent != nil && string(candidate.Agent.Id) == method {
			_, err := s.conn.Authenticate(ctx, acp.AuthenticateRequest{MethodId: candidate.Agent.Id})
			return err
		}
	}
	return fmt.Errorf("Antigravity does not advertise the configured auth method %q. Update agy or choose another sign-in method.", method)
}

func acpModelOption(options []acp.SessionConfigOption) *acp.SessionConfigOptionSelect {
	for _, opt := range options {
		if sel := opt.Select; sel != nil && (sel.Id == "model" || sel.Category != nil && *sel.Category == "model") {
			return sel
		}
	}
	return nil
}

func selectOptions(sel *acp.SessionConfigOptionSelect) []acp.SessionConfigSelectOption {
	if sel.Options.Ungrouped != nil {
		return *sel.Options.Ungrouped
	}
	var options []acp.SessionConfigSelectOption
	if sel.Options.Grouped != nil {
		for _, group := range *sel.Options.Grouped {
			options = append(options, group.Options...)
		}
	}
	return options
}

func (s *acpSession) reusable(cfg SessionConfig) bool {
	select {
	case <-s.conn.Done():
		return false
	default:
	}
	return cfg.Account == s.cfg.Account && cfg.Guarded == s.cfg.Guarded && cfg.PermissionMode == s.cfg.PermissionMode && maps.Equal(cfg.LaunchEnv, s.cfg.LaunchEnv) && s.cfg.Binary == cfg.Binary && reflect.DeepEqual(s.cfg.Args, cfg.Args) && reflect.DeepEqual(s.cfg.MCPServers, cfg.MCPServers) && cfg.Model == s.cfg.Model
}

type acpHistoryEntry struct{ User, Assistant string }

func (s *acpSession) setConfigOption(ctx context.Context, id acp.SessionConfigId, value string) ([]acp.SessionConfigOption, error) {
	res, err := s.conn.SetSessionConfigOption(ctx, acp.SetSessionConfigOptionRequest{ValueId: &acp.SetSessionConfigOptionValueId{
		SessionId: s.id, ConfigId: id, Value: acp.SessionConfigValueId(value),
	}})
	return res.ConfigOptions, err
}

func (s *acpSession) SendTurn(ctx context.Context, in TurnInput) (turnErr error) {
	if in.Goal != nil {
		s.goal.start(s.sink, in.Goal.Objective)
		defer func() { s.goal.finish(s.sink, turnErr) }()
	}
	modelID, variant := in.Model, false
	confirmed := true
	if s.cfg.Antigravity {
		modelID, variant = antigravityModelChoice(s.options, modelID, in.Settings.Effort)
		if selected := acpModelOption(s.options); selected != nil && string(selected.CurrentValue) == modelID {
			modelID = ""
		}
	}
	if modelID != "" {
		if s.modelOption == "" {
			return errors.New("This agent controls its model. Select the default model in Providers")
		}
		options, err := s.setConfigOption(ctx, s.modelOption, modelID)
		if err != nil {
			return s.turnError(ctx, err)
		}
		if len(options) > 0 {
			s.options = options
		} else {
			confirmed = false
		}
	}
	if s.cfg.ConfirmModel != nil && confirmed {
		if selected := acpModelOption(s.options); selected != nil && selected.CurrentValue != "" {
			name := string(selected.CurrentValue)
			if family, effort, _ := antigravityVariant(name); variant && family == in.Model && (in.Settings.Effort == "" || in.Settings.Effort == effort) {
				name = family
			}
			if err := s.cfg.ConfirmModel(name); err != nil {
				return err
			}
		}
	}
	if s.cfg.Antigravity {
		effort := acpEffortOption(s.options)
		for _, opt := range s.options {
			sel := opt.Select
			if sel == nil {
				continue
			}
			var value string
			switch {
			case sel.Id == "mode":
				mode := in.Settings.Mode
				if s.cfg.Guarded && mode != "plan" {
					mode = "ask"
				}
				value = antigravityMode(sel, mode)
			case sel == effort && !variant:
				if slices.ContainsFunc(selectOptions(sel), func(choice acp.SessionConfigSelectOption) bool {
					return string(choice.Value) == in.Settings.Effort
				}) {
					value = in.Settings.Effort
				}
			}
			if value == "" || value == string(sel.CurrentValue) {
				continue
			}
			_, err := s.setConfigOption(ctx, sel.Id, value)
			if err != nil {
				return s.turnError(ctx, err)
			}
			sel.CurrentValue = acp.SessionConfigValueId(value)
		}
	}
	images, err := s.promptImages(in.Attachments)
	if err != nil {
		return err
	}
	prompt := FormatTurnPrompt(in.Prompt, in.Attachments)
	var history []json.RawMessage
	if s.cfg.LoadMessages != nil && (s.replay || !s.info.AgentCapabilities.LoadSession) {
		history, err = s.cfg.LoadMessages()
		if err != nil {
			return err
		}
	}
	text := prompt
	if s.replay && len(history) > 0 {
		text = "Previous conversation:\n" + string(rawJSON(history)) + "\n\nCurrent request:\n" + prompt
	}
	if s.cfg.Instructions != "" && !s.introduced {
		text = s.cfg.Instructions + "\n\n" + text
	}
	s.mu.Lock()
	s.turn, s.turnDone = in.TurnID, make(chan struct{})
	s.permissions = map[string]chan string{}
	s.tools = map[acp.ToolCallId]*acpTool{}
	s.planItem = ""
	s.answer.Reset()
	s.held, s.limitNotice = false, ""
	s.mu.Unlock()
	doneWatch := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = s.Interrupt()
		case <-doneWatch:
		}
	}()
	res, err := s.prompt(ctx, in.TurnID, append([]acp.ContentBlock{acp.TextBlock(text)}, images...))
	close(doneWatch)
	s.mu.Lock()
	defer s.mu.Unlock()
	close(s.turnDone)
	s.turn = ""
	s.finishText()
	for id, tool := range s.tools {
		delete(s.tools, id)
		if _, ok := tool.planSteps(); ok {
			continue
		}
		item := s.renderTool(tool, model.ItemFailed)
		item.EndedAs = "interrupted"
		s.sink.ItemCompleted(item)
	}
	if err != nil {
		return s.turnError(ctx, err)
	}
	if s.limitNotice != "" {
		return errors.New(s.limitNotice)
	}
	if res.StopReason != "end_turn" {
		return fmt.Errorf("agent stopped: %s", res.StopReason)
	}
	if res.Usage != nil {
		s.usage.InputTokens, s.usage.OutputTokens = int(res.Usage.InputTokens), int(res.Usage.OutputTokens)
		s.sink.UsageUpdated(in.TurnID, s.usage)
	}
	s.replay, s.introduced = false, true
	if !s.info.AgentCapabilities.LoadSession && s.cfg.SaveMessages != nil {
		updated := append(history, rawJSON(acpHistoryEntry{User: prompt, Assistant: s.answer.String()}))
		if len(updated) > 20 {
			updated = updated[len(updated)-20:]
		}
		return s.cfg.SaveMessages(updated)
	}
	return nil
}

func (s *acpSession) promptImages(attachments []Attachment) ([]acp.ContentBlock, error) {
	var images []acp.ContentBlock
	for _, a := range attachments {
		if a.Kind != "image" {
			continue
		}
		if !s.info.AgentCapabilities.PromptCapabilities.Image {
			return nil, errors.New("This version of the agent does not accept images. Update it and try again.")
		}
		images = append(images, acp.ImageBlock(a.Content, a.MimeType))
	}
	return images, nil
}

func (s *acpSession) prompt(ctx context.Context, turnID string, content []acp.ContentBlock) (acp.PromptResponse, error) {
	delay := time.Second
	for attempt := 1; ; attempt++ {
		res, err := s.conn.Prompt(ctx, acp.PromptRequest{SessionId: s.id, Prompt: content})
		if err == nil || !acpSessionBusy(err) || ctx.Err() != nil {
			return res, err
		}
		s.retries.show(s.sink, turnID, attempt, 0, "the agent is still busy with the previous request")
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return acp.PromptResponse{StopReason: acp.StopReasonCancelled}, nil
		case <-s.conn.Done():
			timer.Stop()
			return res, err
		case <-timer.C:
		}
		delay = min(delay*2, 5*time.Second)
	}
}

func acpSessionBusy(err error) bool {
	var reqErr *acp.RequestError
	if !errors.As(err, &reqErr) || reqErr.Code != -32003 {
		return false
	}
	var data struct {
		Reason string `json:"reason"`
	}
	return json.Unmarshal(reqErr.Data, &data) == nil && data.Reason == "session_busy"
}

func canReplayACPSession(cfg SessionConfig, err error) bool {
	var rejected *acp.RequestError
	if cfg.LoadMessages == nil || !errors.As(err, &rejected) || rejected.Code == -32000 {
		return false
	}
	history, historyErr := cfg.LoadMessages()
	return historyErr == nil && len(history) > 0
}

func normalizeACPAuthError(err error) error {
	var reqErr *acp.RequestError
	if errors.As(err, &reqErr) && reqErr.Code == -32000 {
		return orchestrator.ErrAuthenticationRequired
	}
	return err
}

func (s *acpSession) turnError(ctx context.Context, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err = normalizeACPAuthError(err); errors.Is(err, orchestrator.ErrAuthenticationRequired) {
		return err
	}
	select {
	case <-s.conn.Done():
		s.stderrMu.Lock()
		detail := strings.TrimSpace(s.stderr.String())
		s.stderrMu.Unlock()
		if detail != "" {
			return fmt.Errorf("%s process exited unexpectedly: %s", s.cfg.ProviderName, detail)
		}
		return fmt.Errorf("%s process exited unexpectedly", s.cfg.ProviderName)
	default:
	}
	var reqErr *acp.RequestError
	if !errors.As(err, &reqErr) {
		return err
	}
	msg := strings.TrimSpace(reqErr.Message)
	var data struct {
		Details string `json:"details"`
		Error   string `json:"error"`
		Message string `json:"message"`
	}
	if json.Unmarshal(reqErr.Data, &data) == nil {
		for _, extra := range []string{data.Message, data.Details, data.Error} {
			if extra = strings.TrimSpace(extra); extra != "" && !strings.Contains(msg, extra) {
				msg += ": " + extra
			}
		}
	}
	if msg == "" {
		return err
	}
	return errors.New(msg)
}

func (s *acpSession) finishText() {
	if s.item.ID == "" {
		return
	}
	if s.held {
		s.held = false
		text := strings.TrimSpace(s.text.String())
		if text == "" || acpLimitNotice(text) != "" {
			if text != "" {
				s.limitNotice = acpLimitNotice(text)
			}
			s.item = model.Item{}
			s.text.Reset()
			return
		}
		s.sink.ItemStarted(s.item)
		s.sink.ItemDelta(s.turn, s.item.ID, s.text.String())
	}
	s.item.Status = model.ItemCompleted
	if s.item.Kind == model.ItemReasoning {
		s.item.Payload = rawJSON(model.ReasoningPayload{Text: s.text.String()})
	} else {
		s.item.Payload = rawJSON(model.MessagePayload{Text: s.text.String(), ProviderName: s.cfg.ProviderName})
	}
	s.sink.ItemCompleted(s.item)
	s.item = model.Item{}
	s.text.Reset()
}

func (s *acpSession) chunk(kind model.ItemKind, text string) {
	if s.item.Kind != kind {
		s.finishText()
		s.item = model.Item{ID: NewID(), TurnID: s.turn, Kind: kind, Status: model.ItemInProgress, Payload: rawJSON(model.MessagePayload{})}
		s.held = kind == model.ItemAssistantMessage
		if !s.held {
			s.sink.ItemStarted(s.item)
		}
	}
	s.text.WriteString(text)
	if kind == model.ItemAssistantMessage {
		s.answer.WriteString(text)
	}
	if s.held {
		pending := strings.TrimSpace(s.text.String())
		if pending == "" || strings.HasPrefix(pending, "⚠") && !strings.Contains(pending, "\n") {
			return
		}
		s.held = false
		s.sink.ItemStarted(s.item)
		s.sink.ItemDelta(s.turn, s.item.ID, s.text.String())
		return
	}
	s.sink.ItemDelta(s.turn, s.item.ID, text)
}

func acpLimitNotice(text string) string {
	notice, ok := strings.CutPrefix(text, "⚠")
	notice = strings.TrimSpace(notice)
	if !ok || strings.Contains(notice, "\n") || orchestrator.ClassifyError(errors.New(notice), time.Now()).Code != "usage_limit" {
		return ""
	}
	return notice
}

func (s *acpSession) SessionUpdate(_ context.Context, n acp.SessionNotification) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.turn == "" || n.SessionId != s.id {
		return nil
	}
	u := n.Update
	switch {
	case u.AgentMessageChunk != nil:
		content := u.AgentMessageChunk.Content
		if attachment := acpInlineImage(content); attachment != nil {
			s.finishText()
			payload := rawJSON(model.MessagePayload{ProviderName: s.cfg.ProviderName, Attachments: []model.Attachment{*attachment}})
			s.sink.ItemCompleted(model.Item{ID: NewID(), TurnID: s.turn, Kind: model.ItemAssistantMessage, Status: model.ItemCompleted, Payload: payload})
		} else if text := acpMessageContentText(content); text != "" {
			s.chunk(model.ItemAssistantMessage, text)
		}
	case u.AgentThoughtChunk != nil && u.AgentThoughtChunk.Content.Text != nil:
		s.chunk(model.ItemReasoning, u.AgentThoughtChunk.Content.Text.Text)
	case u.ToolCall != nil:
		s.finishText()
		call := u.ToolCall
		tool := s.tools[call.ToolCallId]
		if tool == nil {
			tool = &acpTool{item: model.Item{ID: NewID(), TurnID: s.turn}, started: time.Now()}
			s.tools[call.ToolCallId] = tool
		}
		update := acp.ToolCallUpdate{ToolCallId: call.ToolCallId, Kind: acp.PatchSet(call.Kind), Title: acp.PatchSet(call.Title), RawInput: acp.PatchSet(call.RawInput), Locations: acp.PatchSet(call.Locations), Content: acp.PatchSet(call.Content), RawOutput: acp.PatchSet(call.RawOutput), Status: acp.PatchSet(call.Status)}
		if call.Name != nil {
			update.Name = acp.PatchSet(*call.Name)
		}
		s.updateTool(update)
	case u.ToolCallUpdate != nil:
		call := u.ToolCallUpdate
		s.updateTool(acp.ToolCallUpdate{ToolCallId: call.ToolCallId, Kind: call.Kind, Name: call.Name, Title: call.Title, RawInput: call.RawInput, Locations: call.Locations, Content: call.Content, RawOutput: call.RawOutput, Status: call.Status})
	case u.Plan != nil:
		s.finishText()
		steps := make([]model.PlanStep, 0, len(u.Plan.Entries))
		for _, entry := range u.Plan.Entries {
			steps = append(steps, model.PlanStep{Text: entry.Content, Status: normalizePlanStatus(string(entry.Status))})
		}
		s.emitPlan(model.Item{Kind: model.ItemPlan, Payload: rawJSON(model.PlanPayload{Steps: steps})})
	case u.UsageUpdate != nil:
		s.usage.ContextTokens, s.usage.ContextWindow = int(u.UsageUpdate.Used), int(u.UsageUpdate.Size)
		s.sink.UsageUpdated(s.turn, s.usage)
	}
	return nil
}

func acpInlineImage(content acp.ContentBlock) *model.Attachment {
	if content.Image != nil {
		return inlineImageAttachment(content.Image.Data, content.Image.MimeType)
	}
	if content.Resource == nil || content.Resource.Resource.BlobResourceContents == nil {
		return nil
	}
	blob := content.Resource.Resource.BlobResourceContents
	if blob.MimeType == nil {
		return nil
	}
	return inlineImageAttachment(blob.Blob, *blob.MimeType)
}

func acpMessageContentText(content acp.ContentBlock) string {
	switch {
	case content.Text != nil:
		return content.Text.Text
	case content.ResourceLink != nil:
		link := content.ResourceLink
		label := link.Name
		if link.Title != nil && strings.TrimSpace(*link.Title) != "" {
			label = *link.Title
		}
		uri := strings.TrimSpace(link.Uri)
		if strings.TrimSpace(label) == "" {
			label = uri
		}
		if parsed, err := url.Parse(uri); err == nil {
			local := parsed.Scheme == "file" && parsed.Host == "" && strings.HasPrefix(parsed.Path, "/") && !strings.HasPrefix(parsed.Path, "//")
			web := (parsed.Scheme == "http" || parsed.Scheme == "https") && parsed.Host != ""
			if local || web {
				return "[" + markdownLabel.Replace(label) + "](<" + parsed.String() + ">)"
			}
		}
		return markdownLabel.Replace(label) + " (`" + strings.ReplaceAll(uri, "`", "") + "`)"
	case content.Resource != nil:
		resource := content.Resource.Resource
		if resource.TextResourceContents != nil {
			return resource.TextResourceContents.Text
		}
		if resource.BlobResourceContents != nil {
			mime := "application/octet-stream"
			if resource.BlobResourceContents.MimeType != nil && strings.TrimSpace(*resource.BlobResourceContents.MimeType) != "" {
				mime = *resource.BlobResourceContents.MimeType
			}
			return "`" + strings.ReplaceAll(mime, "`", "") + "`"
		}
	case content.Image != nil:
		return "`" + strings.ReplaceAll(content.Image.MimeType, "`", "") + "`"
	case content.Audio != nil:
		return "`" + strings.ReplaceAll(content.Audio.MimeType, "`", "") + "`"
	}
	return ""
}

func (s *acpSession) emitPlan(item model.Item) {
	started := s.planItem != ""
	if !started {
		s.planItem = NewID()
	}
	item.ID, item.TurnID, item.Status = s.planItem, s.turn, model.ItemCompleted
	if !started {
		start := item
		start.Status = model.ItemInProgress
		s.sink.ItemStarted(start)
	}
	s.sink.ItemCompleted(item)
}

func (s *acpSession) updateTool(u acp.ToolCallUpdate) {
	tool := s.tools[u.ToolCallId]
	if tool == nil {
		return
	}
	tool.merge(u)
	status, _ := u.Status.Value()
	if status != acp.ToolCallStatusCompleted && status != acp.ToolCallStatusFailed {
		if _, ok := tool.planSteps(); ok {
			return
		}
		item := s.renderTool(tool, model.ItemInProgress)
		if tool.item.Kind == "" {
			s.sink.ItemStarted(item)
		} else if string(item.Payload) != string(tool.item.Payload) {
			EmitItemUpdated(s.sink, item)
		}
		tool.item = item
		return
	}
	delete(s.tools, u.ToolCallId)
	itemStatus := model.ItemCompleted
	if status == acp.ToolCallStatusFailed {
		itemStatus = model.ItemFailed
	}
	item := s.renderTool(tool, itemStatus)
	if item.Kind == model.ItemPlan {
		if itemStatus == model.ItemFailed {
			item.Payload = rawJSON(model.PlanPayload{Error: TruncateText(tool.text())})
			s.sink.ItemCompleted(item)
		} else {
			s.emitPlan(item)
		}
		return
	}
	if tool.item.Kind == "" {
		start := item
		start.Status = model.ItemInProgress
		s.sink.ItemStarted(start)
	}
	s.sink.ItemCompleted(item)
}

func (s *acpSession) RequestPermission(ctx context.Context, req acp.RequestPermissionRequest) (acp.RequestPermissionResponse, error) {
	cancelled := acp.RequestPermissionResponse{Outcome: acp.RequestPermissionOutcome{Cancelled: &acp.RequestPermissionOutcomeCancelled{}}}
	s.mu.Lock()
	if s.turn == "" || req.SessionId != s.id {
		s.mu.Unlock()
		return cancelled, nil
	}
	id, reply := NewID(), make(chan string, 1)
	s.permissions[id] = reply
	turnID, done := s.turn, s.turnDone
	tool := s.tools[req.ToolCall.ToolCallId]
	if tool == nil {
		tool = &acpTool{}
	}
	tool.merge(req.ToolCall)
	itemID := tool.item.ID
	if tool.item.Kind != "" {
		if item := s.renderTool(tool, model.ItemInProgress); string(item.Payload) != string(tool.item.Payload) {
			tool.item = item
			EmitItemUpdated(s.sink, item)
		}
	}
	if itemID == "" {
		itemID = NewID()
	}
	title := tool.title
	if title == "" {
		title = tool.toolName()
	}
	command := tool.inputString("CommandLine", "command", "cmd")
	description := tool.inputString("toolSummary", "description")
	input := TruncateText(string(tool.input))
	var paths []string
	for _, loc := range tool.locations {
		if loc.Path == "" {
			continue
		}
		if canon := CanonicalWorkspacePath(s.cfg.Workspace, loc.Path); canon != "" {
			paths = append(paths, canon)
		} else {
			paths = append(paths, loc.Path)
		}
	}
	kind := tool.kind
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.permissions, id); s.mu.Unlock() }()
	options := []string{"allow", "deny"}
	structured := []model.ApprovalOption{{ID: "allow", Label: "Allow", Intent: "allow_once"}}
	if slices.ContainsFunc(req.Options, func(option acp.PermissionOption) bool { return option.Kind == "allow_always" }) {
		options = []string{"allow", "always", "deny"}
		structured = append(structured, model.ApprovalOption{ID: "always", Label: "Always allow", Intent: "allow_always"})
	}
	structured = append(structured, model.ApprovalOption{ID: "deny", Label: "Deny", Intent: "reject_once"})
	for i, choice := range structured {
		if !slices.ContainsFunc(req.Options, func(o acp.PermissionOption) bool { return string(o.Kind) == choice.Intent }) {
			structured[i].Intent = "unavailable"
		}
	}
	a := model.Approval{
		ID:                id,
		TurnID:            turnID,
		ThreadID:          s.cfg.ThreadID,
		ItemID:            itemID,
		Summary:           "Allow " + title + "?",
		DisplayName:       title,
		Kind:              "tool",
		Tool:              title,
		Command:           input,
		Paths:             paths,
		Options:           options,
		StructuredOptions: structured,
		Status:            "pending",
	}
	switch {
	case kind == acp.ToolKindExecute && command != "":
		a.Kind, a.Tool, a.DisplayName, a.Command, a.Summary, a.Description = "command", "Bash", "Bash", command, "Run command: "+command, description
	case kind == acp.ToolKindEdit || kind == acp.ToolKindDelete || kind == acp.ToolKindMove:
		a.Kind, a.Tool, a.DisplayName, a.Command, a.Summary = "file_change", "Write", "File change", "", "Apply file changes"
	}
	s.sink.ApprovalRequested(a)
	var preferred []acp.PermissionOptionKind
	select {
	case <-ctx.Done():
		return cancelled, nil
	case <-done:
		return cancelled, nil
	case decision := <-reply:
		if decision == "allow_once" || decision == "reject_once" {
			preferred = []acp.PermissionOptionKind{acp.PermissionOptionKind(decision)}
		} else if decision == "allow" || decision == "always" {
			preferred = []acp.PermissionOptionKind{"allow_once", "allow_always"}
			if decision == "always" {
				preferred = []acp.PermissionOptionKind{"allow_always", "allow_once"}
			}
		} else {
			preferred = []acp.PermissionOptionKind{"reject_once", "reject_always"}
		}
	}
	for _, want := range preferred {
		for _, option := range req.Options {
			if option.Kind == want {
				return acp.RequestPermissionResponse{Outcome: acp.RequestPermissionOutcome{Selected: &acp.RequestPermissionOutcomeSelected{OptionId: option.OptionId}}}, nil
			}
		}
	}
	return cancelled, nil
}

func (s *acpSession) RespondApproval(id string, d Decision) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ch := s.permissions[id]; ch != nil {
		action := d.Action
		if d.Once {
			action = "reject_once"
			if d.Action == "allow" {
				action = "allow_once"
			}
		}
		select {
		case ch <- action:
			return nil
		default:
		}
	}
	return errors.New("Permission request is no longer pending")
}

func (s *acpSession) Interrupt() error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	return s.conn.Cancel(ctx, acp.CancelNotification{SessionId: s.id})
}

func (s *acpSession) ProcessLiveness() string {
	if s.cmd != nil && s.cmd.Process != nil && s.cmd.ProcessState == nil {
		return "alive"
	}
	return "unverifiable"
}

func (s *acpSession) Compact() error { return ErrUnsupported }
func (s *acpSession) Close() error {
	s.closeOnce.Do(func() {
		_ = s.stdin.Close()
		done := make(chan struct{})
		go func() {
			_ = s.cmd.Wait()
			close(done)
		}()
		select {
		case <-done:
		case <-time.After(300 * time.Millisecond):
			if s.cmd != nil && s.cmd.Process != nil {
				_ = killProcessGroup(s.cmd.Process)
			}
			<-done
		}
	})
	return nil
}

func (*acpSession) ReadTextFile(context.Context, acp.ReadTextFileRequest) (acp.ReadTextFileResponse, error) {
	return acp.ReadTextFileResponse{}, acp.NewMethodNotFound("ReadTextFile")
}

func (*acpSession) WriteTextFile(context.Context, acp.WriteTextFileRequest) (acp.WriteTextFileResponse, error) {
	return acp.WriteTextFileResponse{}, acp.NewMethodNotFound("WriteTextFile")
}

func (*acpSession) CreateTerminal(context.Context, acp.CreateTerminalRequest) (acp.CreateTerminalResponse, error) {
	return acp.CreateTerminalResponse{}, acp.NewMethodNotFound("CreateTerminal")
}

func (*acpSession) KillTerminal(context.Context, acp.KillTerminalRequest) (acp.KillTerminalResponse, error) {
	return acp.KillTerminalResponse{}, acp.NewMethodNotFound("KillTerminal")
}

func (*acpSession) TerminalOutput(context.Context, acp.TerminalOutputRequest) (acp.TerminalOutputResponse, error) {
	return acp.TerminalOutputResponse{}, acp.NewMethodNotFound("TerminalOutput")
}

func (*acpSession) ReleaseTerminal(context.Context, acp.ReleaseTerminalRequest) (acp.ReleaseTerminalResponse, error) {
	return acp.ReleaseTerminalResponse{}, acp.NewMethodNotFound("ReleaseTerminal")
}

func (*acpSession) WaitForTerminalExit(context.Context, acp.WaitForTerminalExitRequest) (acp.WaitForTerminalExitResponse, error) {
	return acp.WaitForTerminalExitResponse{}, acp.NewMethodNotFound("WaitForTerminalExit")
}

func (*acpSession) CreateElicitation(context.Context, acp.CreateElicitationRequest) (acp.CreateElicitationResponse, error) {
	return acp.CreateElicitationResponse{}, acp.NewMethodNotFound("CreateElicitation")
}

func (*acpSession) CompleteElicitation(context.Context, acp.CompleteElicitationNotification) error {
	return acp.NewMethodNotFound("CompleteElicitation")
}
