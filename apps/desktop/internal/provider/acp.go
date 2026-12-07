package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	acp "github.com/coder/acp-go-sdk"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/orchestrator"
)

type ACPAdapter struct{}

func (ACPAdapter) ID() string { return "acp" }
func (ACPAdapter) Capabilities(string) Capabilities {
	return Capabilities{Modes: []string{"ask"}, Approvals: true, Interrupt: true, StreamText: true, Usage: true, ContextWindow: true, Resume: true}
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
	replay      bool

	mu          sync.Mutex
	turn        string
	item        model.Item
	text        strings.Builder
	answer      strings.Builder
	held        bool
	limitNotice string
	tools       map[acp.ToolCallId]*acpTool
	permissions map[string]chan string
	turnDone    chan struct{}
	usage       model.Usage
	closeOnce   sync.Once
	retries     retryNotice
	stderrMu    sync.Mutex
	stderr      bytes.Buffer
}

func startACP(ctx context.Context, cfg SessionConfig, sink Sink) (*acpSession, error) {
	cmd := exec.Command(cfg.Binary, cfg.Args...)
	cmd.Dir, cmd.Env = cfg.Workspace, cfg.Env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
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
	if err := cmd.Start(); err != nil {
		stdin.Close()
		stdout.Close()
		return nil, err
	}
	s.conn = acp.NewClientSideConnection(s, stdin, stdout)
	s.info, err = s.conn.Initialize(ctx, acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber, ClientInfo: &acp.Implementation{Name: "hunklo", Version: "1"}})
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
		server := acp.McpServerStdio{Name: entry.Name, Command: entry.Command, Args: append([]string{}, entry.Args...), Env: []acp.EnvVariable{}}
		for name, value := range entry.Env {
			server.Env = append(server.Env, acp.EnvVariable{Name: name, Value: value})
		}
		servers = append(servers, acp.McpServer{Stdio: &server})
	}
	var options []acp.SessionConfigOption
	if cfg.RemoteID != "" && s.info.AgentCapabilities.LoadSession {
		id := acp.SessionId(cfg.RemoteID)
		res, loadErr := s.conn.LoadSession(ctx, acp.LoadSessionRequest{SessionId: id, Cwd: cfg.Workspace, McpServers: servers})
		if loadErr != nil {
			s.Close()
			return nil, normalizeACPAuthError(loadErr)
		}
		s.id, options = id, res.ConfigOptions
	} else {
		res, newErr := s.conn.NewSession(ctx, acp.NewSessionRequest{Cwd: cfg.Workspace, McpServers: servers})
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
	return cfg.Account == s.cfg.Account && cfg.PermissionMode == s.cfg.PermissionMode && maps.Equal(cfg.LaunchEnv, s.cfg.LaunchEnv) && s.cfg.Binary == cfg.Binary && reflect.DeepEqual(s.cfg.Args, cfg.Args) && reflect.DeepEqual(s.cfg.MCPServers, cfg.MCPServers) && cfg.Model == s.cfg.Model
}

type acpHistoryEntry struct{ User, Assistant string }

func (s *acpSession) setConfigOption(ctx context.Context, id acp.SessionConfigId, value string) ([]acp.SessionConfigOption, error) {
	res, err := s.conn.SetSessionConfigOption(ctx, acp.SetSessionConfigOptionRequest{ValueId: &acp.SetSessionConfigOptionValueId{
		SessionId: s.id, ConfigId: id, Value: acp.SessionConfigValueId(value),
	}})
	return res.ConfigOptions, err
}

func (s *acpSession) SendTurn(ctx context.Context, in TurnInput) error {
	modelID, variant := in.Model, false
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
				value = antigravityMode(sel, in.Settings.Mode)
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
	prompt := FormatTurnPrompt(in.Prompt, in.Attachments)
	var history []json.RawMessage
	var err error
	if !s.info.AgentCapabilities.LoadSession && s.cfg.LoadMessages != nil {
		history, err = s.cfg.LoadMessages()
		if err != nil {
			return err
		}
	}
	text := prompt
	if s.replay && len(history) > 0 {
		text = "Previous conversation:\n" + string(rawJSON(history)) + "\n\nCurrent request:\n" + prompt
	}
	s.mu.Lock()
	s.turn, s.turnDone = in.TurnID, make(chan struct{})
	s.permissions = map[string]chan string{}
	s.tools = map[acp.ToolCallId]*acpTool{}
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
	res, err := s.prompt(ctx, in.TurnID, text)
	close(doneWatch)
	s.mu.Lock()
	defer s.mu.Unlock()
	close(s.turnDone)
	s.turn = ""
	s.finishText()
	for id, tool := range s.tools {
		tool.item.Status = model.ItemFailed
		tool.item.EndedAs = "interrupted"
		s.sink.ItemCompleted(tool.item)
		delete(s.tools, id)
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
	s.replay = false
	if !s.info.AgentCapabilities.LoadSession && s.cfg.SaveMessages != nil {
		updated := append(history, rawJSON(acpHistoryEntry{User: prompt, Assistant: s.answer.String()}))
		if len(updated) > 20 {
			updated = updated[len(updated)-20:]
		}
		return s.cfg.SaveMessages(updated)
	}
	return nil
}

func (s *acpSession) prompt(ctx context.Context, turnID, text string) (acp.PromptResponse, error) {
	delay := time.Second
	for attempt := 1; ; attempt++ {
		res, err := s.conn.Prompt(ctx, acp.PromptRequest{SessionId: s.id, Prompt: []acp.ContentBlock{acp.TextBlock(text)}})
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
		if pending := strings.TrimSpace(s.text.String()); pending == "" || strings.HasPrefix(pending, "⚠") {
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

type acpTool struct {
	item    model.Item
	content []acp.ToolCallContent
	output  json.RawMessage
}

func (s *acpSession) SessionUpdate(_ context.Context, n acp.SessionNotification) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.turn == "" || n.SessionId != s.id {
		return nil
	}
	u := n.Update
	switch {
	case u.AgentMessageChunk != nil && u.AgentMessageChunk.Content.Text != nil:
		s.chunk(model.ItemAssistantMessage, u.AgentMessageChunk.Content.Text.Text)
	case u.AgentThoughtChunk != nil && u.AgentThoughtChunk.Content.Text != nil:
		s.chunk(model.ItemReasoning, u.AgentThoughtChunk.Content.Text.Text)
	case u.ToolCall != nil:
		s.finishText()
		call := u.ToolCall
		item := model.Item{ID: NewID(), TurnID: s.turn, Kind: model.ItemMCPTool, Status: model.ItemInProgress,
			Payload: rawJSON(model.MCPToolPayload{Tool: call.Title, Input: TruncateText(string(call.RawInput))})}
		s.tools[call.ToolCallId] = &acpTool{item: item}
		s.sink.ItemStarted(item)
		s.updateTool(call.ToolCallId, call.Status, call.RawOutput, call.Content)
	case u.ToolCallUpdate != nil:
		call := u.ToolCallUpdate
		status, _ := call.Status.Value()
		output, _ := call.RawOutput.Value()
		content, _ := call.Content.Value()
		s.updateTool(call.ToolCallId, status, output, content)
	case u.UsageUpdate != nil:
		s.usage.ContextTokens, s.usage.ContextWindow = int(u.UsageUpdate.Used), int(u.UsageUpdate.Size)
		s.sink.UsageUpdated(s.turn, s.usage)
	}
	return nil
}

func (s *acpSession) updateTool(id acp.ToolCallId, status acp.ToolCallStatus, output json.RawMessage, content []acp.ToolCallContent) {
	tool := s.tools[id]
	if tool == nil {
		return
	}
	if output != nil {
		tool.output = output
	}
	if content != nil {
		tool.content = content
	}
	if status != "completed" && status != "failed" {
		return
	}
	item := tool.item
	item.Status = model.ItemCompleted
	if status == "failed" {
		item.Status = model.ItemFailed
	}
	var files []model.FileChangeEntry
	var text []string
	for _, block := range tool.content {
		if block.Content != nil && block.Content.Content.Text != nil {
			text = append(text, block.Content.Content.Text.Text)
		}
		if diff := block.Diff; diff != nil && status == "completed" {
			path := diff.Path
			if filepath.IsAbs(path) {
				if rel, err := filepath.Rel(s.cfg.Workspace, path); err == nil {
					path = rel
				}
			}
			kind := "edit"
			oldText := ""
			if diff.OldText == nil {
				kind = "add"
			} else {
				oldText = *diff.OldText
			}
			patch, added, deleted := buildEditDiff(oldText, diff.NewText)
			files = append(files, model.FileChangeEntry{Path: path, Kind: kind, Diff: patch, Added: added, Deleted: deleted})
		}
	}
	var payload model.MCPToolPayload
	_ = json.Unmarshal(item.Payload, &payload)
	payload.Output = TruncateText(strings.Join(text, "\n"))
	if payload.Output == "" {
		payload.Output = TruncateText(string(tool.output))
	}
	item.Payload = rawJSON(payload)
	s.sink.ItemCompleted(item)
	if len(files) > 0 {
		change := model.Item{ID: NewID(), TurnID: s.turn, Kind: model.ItemFileChange, Status: model.ItemInProgress, Payload: rawJSON(model.FileChangePayload{Changes: files})}
		s.sink.ItemStarted(change)
		change.Status = model.ItemCompleted
		s.sink.ItemCompleted(change)
	}
	delete(s.tools, id)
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
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.permissions, id); s.mu.Unlock() }()
	title, _ := req.ToolCall.Title.Value()
	raw, _ := req.ToolCall.RawInput.Value()
	options := []string{"allow", "deny"}
	structured := []model.ApprovalOption{{ID: "allow", Label: "Allow", Intent: "allow_once"}}
	if slices.ContainsFunc(req.Options, func(option acp.PermissionOption) bool { return option.Kind == "allow_always" }) {
		options = []string{"allow", "always", "deny"}
		structured = append(structured, model.ApprovalOption{ID: "always", Label: "Always allow", Intent: "allow_always"})
	}
	structured = append(structured, model.ApprovalOption{ID: "deny", Label: "Deny", Intent: "reject_once"})
	var paths []string
	if locations, ok := req.ToolCall.Locations.Value(); ok {
		for _, loc := range locations {
			if loc.Path == "" {
				continue
			}
			if canon := CanonicalWorkspacePath(s.cfg.Workspace, loc.Path); canon != "" {
				paths = append(paths, canon)
			} else {
				paths = append(paths, loc.Path)
			}
		}
	}
	a := model.Approval{
		ID:                id,
		TurnID:            turnID,
		ThreadID:          s.cfg.ThreadID,
		Summary:           "Allow " + title + "?",
		DisplayName:       title,
		Kind:              "tool",
		Tool:              title,
		Command:           TruncateText(string(raw)),
		Paths:             paths,
		Options:           options,
		StructuredOptions: structured,
		Status:            "pending",
	}
	s.sink.ApprovalRequested(a)
	var preferred []acp.PermissionOptionKind
	select {
	case <-ctx.Done():
		return cancelled, nil
	case <-done:
		return cancelled, nil
	case decision := <-reply:
		if decision == "allow" || decision == "always" {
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
		select {
		case ch <- d.Action:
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
				_ = syscall.Kill(-s.cmd.Process.Pid, syscall.SIGKILL)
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
