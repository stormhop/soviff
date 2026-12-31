package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

type CodexAdapter struct{}

func NewCodexAdapter() *CodexAdapter {
	return &CodexAdapter{}
}

func (a *CodexAdapter) ID() string {
	return "codex"
}

func (a *CodexAdapter) Capabilities(modelName string) Capabilities {
	return Capabilities{
		Modes:         []string{"ask", "auto", "full-access", "own"},
		Approvals:     true,
		Interrupt:     true,
		Resume:        true,
		StreamText:    true,
		Usage:         true,
		ContextWindow: true,
		Cost:          false,
		Plan:          true,
		Compact:       true,
		Goal:          true,
		Images:        true,
		Rollback:      true,
	}
}

func CodexFolderTrustOverride(path string) string {
	return fmt.Sprintf("projects.%q.trust_level=\"trusted\"", path)
}

func (a *CodexAdapter) Open(ctx context.Context, cfg SessionConfig, sink Sink) (Session, error) {
	args := append([]string{}, cfg.Args...)
	for _, override := range codexMCPOverrides(cfg.MCPServers) {
		args = append(args, "-c", override)
	}
	args = append(args, "app-server")
	if cfg.TrustedProject {
		args = append(args, "-c", CodexFolderTrustOverride(cfg.Workspace))
	}
	sess, err := openCodexAppServer(ctx, cfg, sink, args)
	if err == nil {
		return sess, nil
	}
	if errors.Is(err, errAppServerFallback) {
		return &codexExecSession{cfg: cfg, sink: sink}, nil
	}
	return nil, err
}

var errAppServerFallback = errors.New("app-server unavailable")

const agentLineLimit = 64 << 20

type rpcEnvelope struct {
	JSONRPC string          `json:"jsonrpc,omitempty"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type pendingRPC struct {
	ch chan rpcEnvelope
}

type questionAnswers struct {
	remaining int
	answers   map[string]any
}
type pendingApproval struct {
	question    string
	questions   []model.StructuredQuestion
	group       *questionAnswers
	rpcID       json.RawMessage
	method      string
	permissions json.RawMessage
}

type codexAppSession struct {
	cfg               SessionConfig
	sink              Sink
	cmd               *exec.Cmd
	stdin             io.WriteCloser
	writeMu           sync.Mutex
	nextID            atomic.Int64
	mu                sync.Mutex
	pending           map[int64]pendingRPC
	approvals         map[string]pendingApproval
	quotaReset        [3]int64
	remoteThreadID    string
	activeTurnID      string
	remoteTurnID      string
	turnErrors        []codexTurnError
	turns             map[string]string
	turnDone          chan error
	itemIDs           map[string]string
	startedItems      map[string]bool
	stderr            bytes.Buffer
	readerDone        chan struct{}
	processDone       chan struct{}
	closed            bool
	retries           retryNotice
	sampleUnsupported atomic.Bool
	sampleCancel      context.CancelFunc
	children          map[string]*codexChild
	nested            map[string]*codexChild
	orphans           map[string][]rpcEnvelope
	orphanBytes       int
	emitMu            sync.Mutex
	itemTurns         map[string]string
	patchPaths        map[string][]string
	terminals         map[string]*codexTerminal
	goal              *model.ThreadGoal
	goalTurns         int
	goalWaiting       bool
	goalTimer         *time.Timer
	strayTurnID       string
	longUsage         codexLongUsage
	agentUsage        map[string]*codexAgentUsage
}

type codexAgentUsage struct {
	model.AgentUsage
	total int
}

type codexLongUsage struct {
	turnID                       string
	total, input, cached, output int
}

type codexTurnError struct {
	message string
	code    string
}

func codexTurnFailure(final codexTurnError, events []codexTurnError, reset int64) error {
	var reasons []string
	var quota, unavailable bool
	for _, event := range append([]codexTurnError{final}, events...) {
		quota = quota || strings.Contains(event.code, "usageLimitExceeded")
		unavailable = unavailable || event.code == "modelNotFound"
		text := strings.TrimSpace(event.message)
		if text != "" && !slices.Contains(reasons, text) {
			reasons = append(reasons, text)
		}
	}
	if len(reasons) == 0 {
		reasons = append(reasons, "Codex turn failed")
	}
	message := strings.Join(reasons, "\n")
	if quota {
		message = "usage limit: " + message
	}
	err := errors.New(message)
	now := time.Now()
	class := orchestrator.ClassifyError(err, now)
	if class.Code == "usage_limit" && class.ResetAt == "" && reset > now.Unix() {
		return fmt.Errorf("%s (resets at %s)", message, time.Unix(reset, 0).UTC().Format(time.RFC3339))
	}
	if unavailable && class.Code == "provider_error" {
		return fmt.Errorf("Model not found: %s", message)
	}
	return err
}

const codexPromptSuggestionPrompt = "Do not call any tools and do not continue the task. Write the message the user is most likely to send you next, worded the way they write to you: a short, direct request of at most 20 words. Prefer a concrete next step that follows from your last reply. Reply with only that message, no quotes or preamble. Reply NO_PREDICTION only if the user has said they are done."

func (s *codexAppSession) beginPromptSuggestion(threadID, remoteTurnID string) func() {
	if threadID == "" || remoteTurnID == "" || s.sampleUnsupported.Load() || !s.cfg.suggestsPrompts() {
		return nil
	}
	if _, ok := s.sink.(PromptSuggestionSink); !ok {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	s.mu.Lock()
	if s.sampleCancel != nil {
		s.sampleCancel()
	}
	s.sampleCancel = cancel
	s.mu.Unlock()
	return func() {
		defer cancel()
		s.samplePromptSuggestion(ctx, threadID, remoteTurnID)
	}
}

func (s *codexAppSession) samplePromptSuggestion(ctx context.Context, threadID, remoteTurnID string) {
	if ctx.Err() != nil {
		return
	}
	requestID := s.nextID.Add(1)
	raw, err := s.callWithID(ctx, requestID, "thread/sample", map[string]any{
		"threadId":                   threadID,
		"expectedTurnId":             remoteTurnID,
		"prompt":                     codexPromptSuggestionPrompt,
		"effort":                     "low",
		"threadSource":               "composer_predictions",
		"turnTrigger":                "composer_predictions",
		"responsesapiClientMetadata": map[string]string{"generation_trigger": "composer_prediction"},
	})
	if ctx.Err() != nil {
		cancelCtx, done := context.WithTimeout(context.Background(), 5*time.Second)
		defer done()
		_, _ = s.call(cancelCtx, "thread/sample/cancel", map[string]any{"requestId": requestID})
		return
	}
	if err != nil {
		low := strings.ToLower(err.Error())
		if errors.Is(err, ErrUnsupported) || strings.Contains(low, "method not found") || strings.Contains(low, "unknown method") || strings.Contains(low, "unsupported") {
			s.sampleUnsupported.Store(true)
		}
		return
	}
	var resp struct {
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &resp) != nil {
		return
	}
	s.mu.Lock()
	stale := s.closed || ctx.Err() != nil
	s.mu.Unlock()
	if stale {
		return
	}
	EmitPromptSuggestion(s.sink, resp.Text)
}

func openCodexAppServer(ctx context.Context, cfg SessionConfig, sink Sink, args []string) (*codexAppSession, error) {
	return openCodexConnection(ctx, cfg, sink, args, false)
}

func openCodexConnection(ctx context.Context, cfg SessionConfig, sink Sink, args []string, probe bool) (*codexAppSession, error) {
	cmd := Command(cfg.Binary, args...)
	cmd.Dir = cfg.Workspace
	cmd.Env = cfg.Env
	setProcessGroup(cmd)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	s := &codexAppSession{
		cfg:          cfg,
		sink:         sink,
		cmd:          cmd,
		stdin:        stdin,
		pending:      map[int64]pendingRPC{},
		approvals:    map[string]pendingApproval{},
		itemIDs:      map[string]string{},
		startedItems: map[string]bool{},
		turns:        map[string]string{},
		readerDone:   make(chan struct{}), processDone: make(chan struct{}),
	}
	cmd.Stderr = &boundedStderr{buf: &s.stderr, mu: &s.mu, max: 16000}
	if err := startAgentProcess(cmd); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}
	go func() {
		s.readLoop(stdout)
		_ = cmd.Wait()
		s.mu.Lock()
		unexpected := !s.closed && s.turnDone == nil && s.remoteThreadID != "" && s.cfg.OnIdleExit != nil
		s.mu.Unlock()
		close(s.processDone)
		if unexpected {
			s.cfg.OnIdleExit()
		}
	}()

	initCtx, initCancel := context.WithTimeout(ctx, 8*time.Second)
	defer initCancel()
	if _, err := s.call(initCtx, "initialize", map[string]any{
		"clientInfo": map[string]string{
			"name":    "soviff",
			"title":   "Soviff",
			"version": "0.1.0",
		},
		"capabilities": map[string]bool{"experimentalApi": true},
	}); err != nil {
		_ = s.Close()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errAppServerFallback
	}
	if err := s.notify("initialized", map[string]any{}); err != nil {
		_ = s.Close()
		return nil, errAppServerFallback
	}

	if probe {
		return s, nil
	}
	threadCtx, threadCancel := context.WithTimeout(ctx, 15*time.Second)
	defer threadCancel()
	if err := s.ensureThread(threadCtx); err != nil {
		_ = s.Close()
		return nil, err
	}
	return s, nil
}

type boundedStderr struct {
	mu  *sync.Mutex
	buf *bytes.Buffer
	max int
}

func (b *boundedStderr) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	_, _ = b.buf.Write(p)
	if b.buf.Len() > b.max {
		data := b.buf.Bytes()
		b.buf.Reset()
		_, _ = b.buf.Write(data[len(data)-b.max:])
	}
	return len(p), nil
}

func (s *codexAppSession) ensureThread(ctx context.Context) error {
	method := "thread/start"
	params := map[string]any{"cwd": s.cfg.Workspace}
	if s.cfg.RemoteID != "" {
		method = "thread/resume"
		params["threadId"] = s.cfg.RemoteID
	}
	if s.cfg.Model != "" {
		params["model"] = s.cfg.Model
	}
	shell := map[string]string{}
	for _, pair := range s.cfg.Env {
		k, v, _ := strings.Cut(pair, "=")
		switch k {
		case "SOVIFF_CLI_COMMAND", "SOVIFF_RUNTIME_SOCKET", "SOVIFF_CALLER_TOKEN":
			shell["shell_environment_policy.set."+k] = v
		}
	}
	if len(shell) > 0 {
		params["config"] = shell
	}
	applyCodexPolicy(params, s.cfg.PermissionMode, s.cfg.Guarded, false)
	res, err := s.call(ctx, method, params)
	if err != nil {
		if method == "thread/resume" {
			return fmt.Errorf("Could not resume chat: %w", err)
		}
		return err
	}
	var parsed struct {
		Thread struct {
			ID string `json:"id"`
		} `json:"thread"`
		ThreadID string `json:"threadId"`
		Model    string `json:"model"`
	}
	if json.Unmarshal(res, &parsed) != nil {
		return errors.New("Invalid thread response from Codex app-server")
	}
	if s.cfg.ConfirmModel != nil && parsed.Model != "" {
		if err := s.cfg.ConfirmModel(parsed.Model); err != nil {
			return err
		}
	}
	tid := parsed.Thread.ID
	if tid == "" {
		tid = parsed.ThreadID
	}
	if tid == "" {
		return errors.New("Codex app-server returned empty thread ID")
	}
	s.mu.Lock()
	s.remoteThreadID = tid
	s.mu.Unlock()
	if s.sink != nil {
		s.sink.RemoteID(tid)
	}
	return nil
}

func (s *codexAppSession) writeJSON(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	b = append(b, '\n')
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err = s.stdin.Write(b)
	return err
}

func (s *codexAppSession) notify(method string, params any) error {
	return s.writeJSON(map[string]any{
		"jsonrpc": "2.0",
		"method":  method,
		"params":  params,
	})
}

func (s *codexAppSession) call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	return s.callWithID(ctx, s.nextID.Add(1), method, params)
}

func (s *codexAppSession) callWithID(ctx context.Context, id int64, method string, params any) (json.RawMessage, error) {
	ch := make(chan rpcEnvelope, 1)
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil, errors.New("Session is closed")
	}
	s.pending[id] = pendingRPC{ch: ch}
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		delete(s.pending, id)
		s.mu.Unlock()
	}()

	if err := s.writeJSON(map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"method":  method,
		"params":  params,
	}); err != nil {
		return nil, err
	}

	select {
	case resp, ok := <-ch:
		if !ok {
			return nil, errors.New("Codex app-server closed connection")
		}
		if resp.Error != nil {
			if resp.Error.Code == -32601 {
				return nil, fmt.Errorf("%s: %w", resp.Error.Message, ErrUnsupported)
			}
			return nil, errors.New(resp.Error.Message)
		}
		return resp.Result, nil
	case <-s.readerDone:
		return nil, errors.New("Codex app-server exited")
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *codexAppSession) readLoop(stdout io.Reader) {
	defer func() {
		close(s.readerDone)
		s.stopTerminals("interrupted")
		s.closeChildren("interrupted")
		s.mu.Lock()
		for id, p := range s.pending {
			close(p.ch)
			delete(s.pending, id)
		}
		if s.turnDone != nil {
			select {
			case s.turnDone <- errors.New("Codex app-server exited unexpectedly"):
			default:
			}
		}
		s.mu.Unlock()
	}()

	_ = readLines(stdout, agentLineLimit, func(raw []byte) {
		line := bytes.TrimSpace(raw)
		if len(line) == 0 {
			return
		}
		var env rpcEnvelope
		if json.Unmarshal(line, &env) != nil {
			return
		}
		hasID := len(env.ID) > 0 && string(env.ID) != "null"
		if hasID && env.Method == "" {
			var numID int64
			if json.Unmarshal(env.ID, &numID) == nil {
				s.mu.Lock()
				p, ok := s.pending[numID]
				if ok {
					delete(s.pending, numID)
				}
				s.mu.Unlock()
				if ok {
					p.ch <- env
				}
			}
			return
		}
		if hasID && env.Method != "" {
			s.handleServerRequest(env)
			return
		}
		if env.Method != "" {
			s.handleNotification(env)
		}
	})
}

func (s *codexAppSession) localItemID(rawID string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if rawID == "" {
		return NewID()
	}
	if id, ok := s.itemIDs[rawID]; ok {
		return id
	}
	id := NewID()
	s.itemIDs[rawID] = id
	return id
}

func (s *codexAppSession) currentTurnID() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.activeTurnID
}

func (s *codexAppSession) ensureStarted(turnID, localID string, kind model.ItemKind, payload any) {
	s.mu.Lock()
	already := s.startedItems[localID]
	if !already {
		s.startedItems[localID] = true
	}
	s.mu.Unlock()
	if !already && s.sink != nil {
		b, _ := json.Marshal(payload)
		s.sink.ItemStarted(model.Item{
			ID:      localID,
			TurnID:  turnID,
			Kind:    kind,
			Status:  model.ItemInProgress,
			Payload: b,
		})
	}
}

func (s *codexAppSession) mapCodexItem(turnID string, raw json.RawMessage, status model.ItemStatus) (model.Item, bool) {
	return s.mapCodexItemWith(turnID, raw, status, s.localItemID)
}

func (s *codexAppSession) mapCodexItemWith(turnID string, raw json.RawMessage, status model.ItemStatus, localItemID func(string) string) (model.Item, bool) {
	var base struct {
		ID               string   `json:"id"`
		Type             string   `json:"type"`
		Text             string   `json:"text"`
		Command          string   `json:"command"`
		Cwd              string   `json:"cwd"`
		AggregatedOutput string   `json:"aggregatedOutput"`
		Output           string   `json:"output"`
		ExitCode         *int     `json:"exitCode"`
		DurationMs       *int64   `json:"durationMs"`
		Status           string   `json:"status"`
		Query            string   `json:"query"`
		Server           string   `json:"server"`
		Tool             string   `json:"tool"`
		Summary          []string `json:"summary"`
		Content          []string `json:"content"`
		Phase            string   `json:"phase"`
		MemoryCitation   *struct {
			Entries []struct {
				Path      string `json:"path"`
				LineStart int    `json:"lineStart"`
				LineEnd   int    `json:"lineEnd"`
				Note      string `json:"note"`
			} `json:"entries"`
		} `json:"memoryCitation"`
		Changes []struct {
			Path string          `json:"path"`
			Diff string          `json:"diff"`
			Kind json.RawMessage `json:"kind"`
		} `json:"changes"`
	}
	if json.Unmarshal(raw, &base) != nil || base.Type == "" {
		return model.Item{}, false
	}
	if base.Type == "userMessage" || base.Type == "enteredReviewMode" || base.Type == "exitedReviewMode" {
		return model.Item{}, false
	}
	if base.Type == "contextCompaction" {
		if status != model.ItemCompleted {
			return model.Item{}, false
		}
		b, _ := json.Marshal(model.StatusPayload{Kind: "compacted", Label: "Context compacted"})
		return model.Item{ID: localItemID(base.ID), TurnID: turnID, Kind: model.ItemStatusNotice, Status: model.ItemCompleted, Payload: b}, true
	}
	localID := localItemID(base.ID)
	itemStatus := status
	switch strings.ToLower(base.Status) {
	case "failed":
		itemStatus = model.ItemFailed
	case "declined":
		itemStatus = model.ItemDeclined
	case "inprogress", "in_progress":
		if status == model.ItemInProgress {
			itemStatus = model.ItemInProgress
		}
	}

	switch base.Type {
	case "collabAgentToolCall":
		return s.collabItem(turnID, localID, itemStatus, raw)
	case "subAgentActivity":
		return s.subAgentActivityItem(turnID, localID, raw)
	case "agentMessage":
		payload := model.MessagePayload{Text: base.Text, ProviderName: s.cfg.ProviderName, Phase: base.Phase}
		if base.MemoryCitation != nil {
			for _, entry := range base.MemoryCitation.Entries {
				location := fmt.Sprintf("%s:%d-%d", entry.Path, entry.LineStart, entry.LineEnd)
				payload.MemorySources = append(payload.MemorySources, model.MemorySource{Location: location, Note: entry.Note})
			}
		}
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemAssistantMessage, Status: itemStatus, Payload: rawJSON(payload)}, true

	case "imageGeneration":
		if itemStatus != model.ItemCompleted {
			return model.Item{}, false
		}
		var image struct {
			SavedPath string `json:"savedPath"`
			Result    string `json:"result"`
		}
		if json.Unmarshal(raw, &image) != nil {
			return model.Item{}, false
		}
		payload := model.MessagePayload{ProviderName: s.cfg.ProviderName}
		if filepath.IsAbs(image.SavedPath) {
			href := (&url.URL{Path: filepath.ToSlash(image.SavedPath)}).EscapedPath()
			payload.Text = "![" + markdownLabel.Replace(filepath.Base(image.SavedPath)) + "](<" + href + ">)"
		} else {
			data, mime := image.Result, ""
			if header, body, ok := strings.Cut(data, ";base64,"); ok && strings.HasPrefix(header, "data:image/") {
				data, mime = body, strings.TrimPrefix(header, "data:")
			}
			attachment := inlineImageAttachment(data, mime)
			if attachment == nil {
				return model.Item{}, false
			}
			payload.Attachments = []model.Attachment{*attachment}
		}
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemAssistantMessage, Status: itemStatus, Payload: rawJSON(payload)}, true

	case "reasoning":
		text := strings.Join(base.Content, "\n")
		summary := strings.Join(base.Summary, "\n")
		if text == "" {
			text = base.Text
		}
		b, _ := json.Marshal(model.ReasoningPayload{
			Text:    text,
			Summary: summary,
		})
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemReasoning, Status: itemStatus, Payload: b}, true

	case "commandExecution":
		out := base.AggregatedOutput
		if out == "" {
			out = base.Output
		}
		payload := model.CommandPayload{
			Command:  unwrapCodexShell(base.Command),
			Cwd:      base.Cwd,
			Output:   TruncateText(out),
			ExitCode: base.ExitCode,
		}
		if base.DurationMs != nil {
			payload.DurationMS = *base.DurationMs
		}
		var actions struct {
			CommandActions []codexCommandAction `json:"commandActions"`
		}
		_ = json.Unmarshal(raw, &actions)
		payload.Action, payload.Target = classifyCodexCommandActions(actions.CommandActions)
		b, _ := json.Marshal(payload)
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemCommand, Status: itemStatus, Payload: b}, true

	case "fileChange":
		changes := make([]model.FileChangeEntry, 0, len(base.Changes))
		for _, ch := range base.Changes {
			canon := CanonicalWorkspacePath(s.cfg.Workspace, ch.Path)
			if canon == "" {
				continue
			}
			kind := parsePatchChangeKind(ch.Kind)
			changes = append(changes, model.FileChangeEntry{
				Path: canon,
				Kind: kind,
				Diff: TruncateText(ch.Diff),
			})
		}
		if len(changes) == 0 && status == model.ItemCompleted {
			return model.Item{}, false
		}
		b, _ := json.Marshal(model.FileChangePayload{Changes: changes})
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemFileChange, Status: itemStatus, Payload: b}, true

	case "mcpToolCall":
		var extra struct {
			Arguments json.RawMessage `json:"arguments"`
			Input     json.RawMessage `json:"input"`
		}
		_ = json.Unmarshal(raw, &extra)
		inRaw := extra.Arguments
		if len(inRaw) == 0 {
			inRaw = extra.Input
		}
		b, _ := json.Marshal(model.MCPToolPayload{
			Server: base.Server,
			Tool:   base.Tool,
			Input:  TruncateText(string(inRaw)),
			Output: TruncateText(base.Output),
		})
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemMCPTool, Status: itemStatus, Payload: b}, true

	case "webSearch":
		var extra struct {
			URL    string `json:"url"`
			Output string `json:"output"`
		}
		_ = json.Unmarshal(raw, &extra)
		b, _ := json.Marshal(model.WebPayload{Query: base.Query, URL: extra.URL, Output: TruncateText(extra.Output), Results: extractWebResults(extra.Output)})
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemWeb, Status: itemStatus, Payload: b}, true

	case "plan":
		b, _ := json.Marshal(model.PlanPayload{Title: TruncateText(base.Text)})
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemPlan, Status: itemStatus, Payload: b}, true
	}
	return model.Item{}, false
}

func parsePatchChangeKind(raw json.RawMessage) string {
	if len(raw) == 0 {
		return "update"
	}
	var s string
	if json.Unmarshal(raw, &s) == nil && s != "" {
		return strings.ToLower(s)
	}
	var obj struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(raw, &obj) == nil && obj.Type != "" {
		return strings.ToLower(obj.Type)
	}
	return "update"
}

func (s *codexAppSession) asyncQuestion(item model.Item, raw json.RawMessage) (model.Approval, bool) {
	if item.Kind != model.ItemAssistantMessage || item.Status != model.ItemCompleted || item.TurnID == "" || !bytes.Contains(raw, []byte(`"questions"`)) {
		return model.Approval{}, false
	}
	var msg struct {
		Delivery  string
		Questions []struct {
			Title   string
			Options []string
		}
	}
	if json.Unmarshal(raw, &msg) != nil || msg.Delivery != "async" || len(msg.Questions) == 0 {
		return model.Approval{}, false
	}
	a := model.Approval{
		ID: "async-" + item.ID, ThreadID: s.cfg.ThreadID, TurnID: item.TurnID, ItemID: item.ID,
		Kind: "question", Tool: model.AsyncQuestionTool, PersonOnly: true, Status: "pending",
	}
	for i, question := range msg.Questions {
		title := strings.TrimSpace(question.Title)
		if title == "" {
			return model.Approval{}, false
		}
		q := model.StructuredQuestion{ID: fmt.Sprintf("q-%d", i), Question: title, FreeText: true}
		for j, option := range question.Options {
			if label := strings.TrimSpace(option); label != "" {
				q.Options = append(q.Options, model.ApprovalOption{ID: fmt.Sprintf("%s-opt-%d", q.ID, j), Label: label})
				if i == 0 {
					a.Options = append(a.Options, label)
				}
			}
		}
		a.Questions = append(a.Questions, q)
	}
	a.Summary = a.Questions[0].Question
	if len(a.Questions) > 1 {
		a.Summary = fmt.Sprintf("%s (+%d more)", a.Summary, len(a.Questions)-1)
	}
	return a, true
}

func (s *codexAppSession) handleNotification(env rpcEnvelope) {
	s.trackPatchPaths(env)
	if thread := codexParamsThread(env.Params); s.isChildThread(thread) {
		s.handleChildNotification(thread, env)
		return
	}
	if s.handleGoalNotification(env) {
		return
	}
	turnID := s.currentTurnID()
	switch env.Method {
	case "account/rateLimits/updated":
		if s.cfg.Limits != nil {
			s.cfg.Limits(env.Params)
		}
		type window struct {
			UsedPercent float64
			ResetsAt    int64
		}
		var p struct {
			RateLimits struct {
				LimitID            string
				Primary, Secondary *window
				IndividualLimit    *struct {
					RemainingPercent *float64
					ResetsAt         int64
				}
			}
		}
		if json.Unmarshal(env.Params, &p) == nil && (p.RateLimits.LimitID == "" || p.RateLimits.LimitID == "codex") {
			if limit := p.RateLimits.IndividualLimit; limit != nil && limit.RemainingPercent != nil {
				s.quotaReset[2] = 0
				if *limit.RemainingPercent <= 0 {
					s.quotaReset[2] = limit.ResetsAt
				}
			}
			for i, w := range []*window{p.RateLimits.Primary, p.RateLimits.Secondary} {
				if w != nil {
					s.quotaReset[i] = 0
					if w.UsedPercent >= 100 {
						s.quotaReset[i] = w.ResetsAt
					}
				}
			}
		}
	case "item/started":
		var p struct {
			Item json.RawMessage `json:"item"`
		}
		if json.Unmarshal(env.Params, &p) == nil {
			if it, ok := s.mapCodexItem(turnID, p.Item, model.ItemInProgress); ok {
				it.TurnID = s.itemTurn(it.ID, turnID)
				s.mu.Lock()
				s.startedItems[it.ID] = true
				s.mu.Unlock()
				s.trackTerminal(it, p.Item)
				if s.sink != nil {
					s.sink.ItemStarted(it)
				}
			}
		}

	case "item/completed":
		var p struct {
			Item json.RawMessage `json:"item"`
		}
		if json.Unmarshal(env.Params, &p) == nil {
			if it, ok := s.mapCodexItem(turnID, p.Item, model.ItemCompleted); ok {
				it.TurnID = s.itemTurn(it.ID, turnID)
				it = s.finishTerminal(it)
				if s.sink != nil {
					if approval, ok := s.asyncQuestion(it, p.Item); ok {
						it.Kind = model.ItemApproval
						it.Payload = rawJSON(model.ApprovalPayload{RequestID: approval.ID, Kind: approval.Kind, Summary: approval.Summary})
						s.sink.ItemCompleted(it)
						s.sink.ApprovalRequested(approval)
						return
					}
					s.sink.ItemCompleted(it)
				}
			}
		}

	case "item/agentMessage/delta":
		var p struct {
			ItemID string `json:"itemId"`
			Delta  string `json:"delta"`
		}
		if json.Unmarshal(env.Params, &p) == nil && p.Delta != "" {
			localID := s.localItemID(p.ItemID)
			s.ensureStarted(turnID, localID, model.ItemAssistantMessage, model.MessagePayload{ProviderName: s.cfg.ProviderName})
			if s.sink != nil {
				s.sink.ItemDelta(turnID, localID, p.Delta)
			}
		}

	case "item/reasoning/textDelta", "item/reasoning/summaryTextDelta":
		var p struct {
			ItemID string `json:"itemId"`
			Delta  string `json:"delta"`
		}
		if json.Unmarshal(env.Params, &p) == nil && p.Delta != "" {
			localID := s.localItemID(p.ItemID)
			s.ensureStarted(turnID, localID, model.ItemReasoning, model.ReasoningPayload{})
			if s.sink != nil {
				s.sink.ItemDelta(turnID, localID, p.Delta)
			}
		}

	case "item/commandExecution/outputDelta":
		var p struct {
			ItemID string `json:"itemId"`
			Delta  string `json:"delta"`
		}
		if json.Unmarshal(env.Params, &p) == nil && p.Delta != "" {
			localID := s.localItemID(p.ItemID)
			itemTurn := s.itemTurn(localID, turnID)
			s.ensureStarted(itemTurn, localID, model.ItemCommand, model.CommandPayload{})
			s.terminalOutput(localID, p.Delta)
			if s.sink != nil {
				s.sink.ItemDelta(itemTurn, localID, p.Delta)
			}
		}

	case "turn/plan/updated":
		var p struct {
			Explanation string `json:"explanation"`
			Plan        []struct {
				Step   string `json:"step"`
				Status string `json:"status"`
			} `json:"plan"`
		}
		if json.Unmarshal(env.Params, &p) == nil {
			steps := make([]model.PlanStep, 0, len(p.Plan))
			for _, st := range p.Plan {
				steps = append(steps, model.PlanStep{Text: st.Step, Status: normalizePlanStatus(st.Status)})
			}
			planID := s.localItemID("plan:" + turnID)
			payload, _ := json.Marshal(model.PlanPayload{Title: p.Explanation, Steps: steps})
			it := model.Item{
				ID:      planID,
				TurnID:  turnID,
				Kind:    model.ItemPlan,
				Status:  model.ItemCompleted,
				Payload: payload,
			}
			s.ensureStarted(turnID, planID, model.ItemPlan, model.PlanPayload{Title: p.Explanation, Steps: steps})
			if s.sink != nil {
				s.sink.ItemCompleted(it)
			}
		}

	case "thread/tokenUsage/updated":
		var p struct {
			TokenUsage struct {
				ModelContextWindow int `json:"modelContextWindow"`
				Total              struct {
					InputTokens       int `json:"inputTokens"`
					OutputTokens      int `json:"outputTokens"`
					CachedInputTokens int `json:"cachedInputTokens"`
					TotalTokens       int `json:"totalTokens"`
				} `json:"total"`
				Last struct {
					InputTokens       int `json:"inputTokens"`
					OutputTokens      int `json:"outputTokens"`
					CachedInputTokens int `json:"cachedInputTokens"`
					TotalTokens       int `json:"totalTokens"`
				} `json:"last"`
			} `json:"tokenUsage"`
		}
		if json.Unmarshal(env.Params, &p) == nil {
			ctxTokens := p.TokenUsage.Last.TotalTokens
			if ctxTokens == 0 {
				ctxTokens = p.TokenUsage.Last.InputTokens + p.TokenUsage.Last.OutputTokens
			}
			if ctxTokens == 0 {
				ctxTokens = p.TokenUsage.Total.TotalTokens
			}
			s.mu.Lock()
			long := &s.longUsage
			if long.turnID != turnID {
				*long = codexLongUsage{turnID: turnID, total: long.total}
			}
			if last := p.TokenUsage.Last; last.InputTokens > model.LongContextTokens && p.TokenUsage.Total.TotalTokens != long.total {
				long.input += last.InputTokens
				long.cached += last.CachedInputTokens
				long.output += last.OutputTokens
			}
			long.total = p.TokenUsage.Total.TotalTokens
			u := model.Usage{
				InputTokens:   p.TokenUsage.Total.InputTokens,
				OutputTokens:  p.TokenUsage.Total.OutputTokens,
				CachedTokens:  p.TokenUsage.Total.CachedInputTokens,
				LongInput:     long.input,
				LongOutput:    long.output,
				LongCached:    long.cached,
				ContextTokens: ctxTokens,
				ContextWindow: p.TokenUsage.ModelContextWindow,
				CostKnown:     false,
			}
			s.mu.Unlock()
			if s.sink != nil {
				s.sink.UsageUpdated(turnID, u)
			}
		}

	case "turn/completed":
		var p struct {
			Turn struct {
				ID     string `json:"id"`
				Status string `json:"status"`
				Error  *struct {
					Message        string          `json:"message"`
					CodexErrorInfo json.RawMessage `json:"codexErrorInfo"`
				} `json:"error"`
			} `json:"turn"`
		}
		_ = json.Unmarshal(env.Params, &p)
		s.mu.Lock()
		if p.Turn.ID != "" && s.remoteTurnID != "" && p.Turn.ID != s.remoteTurnID {
			s.mu.Unlock()
			return
		}
		if s.strayTurnID == p.Turn.ID {
			s.strayTurnID = ""
		}
		s.mu.Unlock()
		if s.continueGoal(p.Turn.Status) {
			return
		}
		s.mu.Lock()
		completedTurnID := p.Turn.ID
		if completedTurnID == "" {
			completedTurnID = s.remoteTurnID
		}
		ch, threadID := s.turnDone, s.remoteThreadID
		reports := s.turnErrors
		s.turnErrors = nil
		s.orphans, s.orphanBytes = nil, 0
		s.mu.Unlock()
		var turnErr error
		if strings.EqualFold(p.Turn.Status, "failed") {
			var final codexTurnError
			if p.Turn.Error != nil {
				final.message = p.Turn.Error.Message
				final.code = strings.Trim(string(p.Turn.Error.CodexErrorInfo), `"`)
			}
			turnErr = codexTurnFailure(final, reports, max(s.quotaReset[0], s.quotaReset[1], s.quotaReset[2]))
		} else {
			if strings.EqualFold(p.Turn.Status, "interrupted") {
				turnErr = context.Canceled
			}
			if s.sink != nil {
				for _, report := range reports {
					if report.code != "usageLimitExceeded" {
						s.sink.Error(turnID, report.message, report.code, "")
					}
				}
			}
		}
		s.detachTerminals(turnID)
		if strings.EqualFold(p.Turn.Status, "interrupted") {
			s.stopTurnChildren()
		} else {
			s.detachChildren()
		}
		if strings.EqualFold(p.Turn.Status, "completed") && turnErr == nil {
			if suggest := s.beginPromptSuggestion(threadID, completedTurnID); suggest != nil {
				go suggest()
			}
		}
		if ch != nil {
			select {
			case ch <- turnErr:
			default:
			}
		}

	case "error":
		var p struct {
			TurnID    string `json:"turnId"`
			WillRetry bool   `json:"willRetry"`
			Error     struct {
				Message        string          `json:"message"`
				CodexErrorInfo json.RawMessage `json:"codexErrorInfo"`
			} `json:"error"`
		}
		if json.Unmarshal(env.Params, &p) != nil || turnID == "" {
			return
		}
		s.mu.Lock()
		if turnID != s.activeTurnID || (p.TurnID != "" && s.remoteTurnID != "" && p.TurnID != s.remoteTurnID) {
			s.mu.Unlock()
			return
		}
		if p.WillRetry {
			s.mu.Unlock()
			s.retries.show(s.sink, turnID, 0, 0, p.Error.Message)
			return
		}
		report := codexTurnError{message: strings.TrimSpace(p.Error.Message), code: strings.Trim(string(p.Error.CodexErrorInfo), `"`)}
		if report.message == "" {
			report.message = "Codex reported an error"
		}
		if !slices.Contains(s.turnErrors, report) {
			s.turnErrors = append(s.turnErrors, report)
		}
		s.mu.Unlock()
	}
}

func (s *codexAppSession) handleServerRequest(env rpcEnvelope) {
	turnID := s.currentTurnID()
	if s.cfg.PermissionMode == TeamReadOnly && (strings.HasSuffix(env.Method, "/requestApproval") || env.Method == "mcpServer/elicitation/request") {
		_ = s.writeJSON(map[string]any{"jsonrpc": "2.0", "id": env.ID, "error": map[string]any{"code": -32601, "message": "Read-only team workers cannot request elevated permissions"}})
		return
	}
	switch env.Method {
	case "item/commandExecution/requestApproval":
		var p struct {
			ApprovalID string `json:"approvalId"`
			Command    string `json:"command"`
			Cwd        string `json:"cwd"`
			ItemID     string `json:"itemId"`
			Reason     string `json:"reason"`
		}
		_ = json.Unmarshal(env.Params, &p)
		reqID := p.ApprovalID
		if reqID == "" {
			reqID = NewID()
		}
		s.mu.Lock()
		s.approvals[reqID] = pendingApproval{rpcID: env.ID, method: env.Method}
		s.mu.Unlock()
		p.Command = unwrapCodexShell(p.Command)
		summary := p.Reason
		if summary == "" {
			summary = "Run command: " + p.Command
		}
		if s.sink != nil {
			s.requestApproval(env.Params, model.Approval{
				ID:             reqID,
				ThreadID:       s.cfg.ThreadID,
				TurnID:         turnID,
				ItemID:         s.localItemID(p.ItemID),
				Kind:           "command",
				Tool:           "Bash",
				DisplayName:    "Bash",
				DecisionReason: p.Reason,
				Summary:        summary,
				Command:        p.Command,
				Options:        []string{"allow", "deny", "always"},
				StructuredOptions: []model.ApprovalOption{
					{ID: "allow", Label: "Allow", Intent: "allow_once"},
					{ID: "always", Label: "Always allow", Intent: "allow_always"},
					{ID: "deny", Label: "Deny", Intent: "reject_once"},
				},
				Status: "pending",
			})
		}

	case "item/tool/requestUserInput":
		var p struct {
			Questions []struct {
				ID          string `json:"id"`
				Header      string `json:"header"`
				Question    string `json:"question"`
				MultiSelect bool   `json:"multiSelect"`
				Options     []struct {
					Label       string `json:"label"`
					Description string `json:"description"`
				} `json:"options"`
			} `json:"questions"`
		}
		if json.Unmarshal(env.Params, &p) != nil || len(p.Questions) == 0 || s.sink == nil {
			_ = s.writeJSON(map[string]any{"jsonrpc": "2.0", "id": env.ID, "result": map[string]any{"answers": map[string]any{}}})
			return
		}
		reqID := NewID()
		group := &questionAnswers{remaining: 1, answers: map[string]any{}}
		questions := make([]model.StructuredQuestion, 0, len(p.Questions))
		flatOptions := []string{}
		for idx, q := range p.Questions {
			qid := q.ID
			if qid == "" {
				qid = fmt.Sprintf("q-%d", idx)
			}
			opts := make([]model.ApprovalOption, 0, len(q.Options))
			for oi, o := range q.Options {
				opts = append(opts, model.ApprovalOption{
					ID:          fmt.Sprintf("%s-opt-%d", qid, oi),
					Label:       o.Label,
					Description: o.Description,
				})
				if idx == 0 {
					flatOptions = append(flatOptions, o.Label)
				}
			}
			questions = append(questions, model.StructuredQuestion{
				ID:          qid,
				Header:      q.Header,
				Question:    q.Question,
				MultiSelect: q.MultiSelect,
				Options:     opts,
				FreeText:    true,
				Placeholder: "Type your answer",
			})
		}
		s.mu.Lock()
		s.approvals[reqID] = pendingApproval{rpcID: env.ID, method: env.Method, question: questions[0].ID, group: group, questions: questions}
		s.mu.Unlock()
		summary := p.Questions[0].Question
		if len(p.Questions) > 1 {
			summary = fmt.Sprintf("%s (+%d more)", summary, len(p.Questions)-1)
		}
		s.requestApproval(env.Params, model.Approval{
			ID:         reqID,
			ThreadID:   s.cfg.ThreadID,
			TurnID:     turnID,
			Kind:       "question",
			Tool:       "requestUserInput",
			PersonOnly: true,
			Summary:    summary,
			Options:    flatOptions,
			Questions:  questions,
			Status:     "pending",
		})
	case "item/fileChange/requestApproval":
		var p struct {
			ApprovalID string `json:"approvalId"`
			GrantRoot  string `json:"grantRoot"`
			ItemID     string `json:"itemId"`
			Reason     string `json:"reason"`
		}
		_ = json.Unmarshal(env.Params, &p)
		reqID := p.ApprovalID
		if reqID == "" {
			reqID = NewID()
		}
		s.mu.Lock()
		s.approvals[reqID] = pendingApproval{rpcID: env.ID, method: env.Method}
		s.mu.Unlock()
		var paths []string
		if p.GrantRoot != "" {
			if canon := CanonicalWorkspacePath(s.cfg.Workspace, p.GrantRoot); canon != "" {
				paths = []string{canon}
			} else {
				paths = []string{p.GrantRoot}
			}
		}
		canAlways := len(paths) > 0
		s.mu.Lock()
		for _, path := range s.patchPaths[p.ItemID] {
			if !slices.Contains(paths, path) {
				paths = append(paths, path)
			}
		}
		s.mu.Unlock()
		summary := p.Reason
		if summary == "" {
			summary = "Apply file changes"
		}
		opts := []string{"allow", "deny"}
		structured := []model.ApprovalOption{{ID: "allow", Label: "Allow", Intent: "allow_once"}}
		if canAlways {
			opts = append(opts, "always")
			structured = append(structured, model.ApprovalOption{ID: "always", Label: "Always allow", Intent: "allow_always"})
		}
		structured = append(structured, model.ApprovalOption{ID: "deny", Label: "Deny", Intent: "reject_once"})
		if s.sink != nil {
			s.requestApproval(env.Params, model.Approval{
				ID:                reqID,
				ThreadID:          s.cfg.ThreadID,
				TurnID:            turnID,
				ItemID:            s.localItemID(p.ItemID),
				Kind:              "file_change",
				Tool:              "Write",
				DisplayName:       "File change",
				DecisionReason:    p.Reason,
				BlockedPath:       p.GrantRoot,
				Summary:           summary,
				Paths:             paths,
				Options:           opts,
				StructuredOptions: structured,
				Status:            "pending",
			})
		}

	case "item/permissions/requestApproval":
		var p struct {
			ItemID      string          `json:"itemId"`
			Reason      string          `json:"reason"`
			Permissions json.RawMessage `json:"permissions"`
		}
		_ = json.Unmarshal(env.Params, &p)
		reqID := NewID()
		paths := codexPermissionPaths(p.Permissions)
		s.mu.Lock()
		s.approvals[reqID] = pendingApproval{rpcID: env.ID, method: env.Method, permissions: append(json.RawMessage(nil), p.Permissions...)}
		s.mu.Unlock()
		summary := p.Reason
		if summary == "" {
			summary = "Grant additional permissions"
		}
		options := []string{"allow", "deny"}
		structured := []model.ApprovalOption{{ID: "allow", Label: "Allow", Intent: "allow_once"}}
		if len(paths) == 1 {
			options = append(options, "always")
			structured = append(structured, model.ApprovalOption{ID: "always", Label: "Always allow", Intent: "allow_always"})
		}
		structured = append(structured, model.ApprovalOption{ID: "deny", Label: "Deny", Intent: "reject_once"})
		if s.sink != nil {
			s.requestApproval(env.Params, model.Approval{
				ID:                reqID,
				ThreadID:          s.cfg.ThreadID,
				TurnID:            turnID,
				ItemID:            s.localItemID(p.ItemID),
				Kind:              "permissions",
				Tool:              "permissions",
				DisplayName:       "Permissions",
				DecisionReason:    p.Reason,
				Summary:           summary,
				Paths:             paths,
				Options:           options,
				StructuredOptions: structured,
				Status:            "pending",
			})
		}

	case "mcpServer/elicitation/request":
		if !s.handleCodexElicitation(turnID, env) && len(env.ID) > 0 {
			_ = s.writeJSON(map[string]any{
				"jsonrpc": "2.0",
				"id":      env.ID,
				"error":   map[string]any{"code": -32601, "message": "Unsupported server request: " + env.Method},
			})
		}

	default:
		if len(env.ID) > 0 {
			_ = s.writeJSON(map[string]any{
				"jsonrpc": "2.0",
				"id":      env.ID,
				"error":   map[string]any{"code": -32601, "message": "Unsupported server request: " + env.Method},
			})
		}
	}
}

func (s *codexAppSession) handleCodexElicitation(turnID string, env rpcEnvelope) bool {
	var p struct {
		ServerName      string          `json:"serverName"`
		Message         string          `json:"message"`
		Mode            string          `json:"mode"`
		RequestedSchema json.RawMessage `json:"requestedSchema"`
		Meta            struct {
			ApprovalKind string          `json:"codex_approval_kind"`
			Persist      json.RawMessage `json:"persist"`
			ToolName     string          `json:"tool_name"`
			ToolParams   json.RawMessage `json:"tool_params"`
		} `json:"_meta"`
	}
	if json.Unmarshal(env.Params, &p) != nil || p.Meta.ApprovalKind != "mcp_tool_call" {
		return false
	}
	if p.Mode != "" && p.Mode != "form" {
		return false
	}
	if len(p.RequestedSchema) > 0 && string(bytes.TrimSpace(p.RequestedSchema)) != "null" {
		var schema struct {
			Type       string         `json:"type"`
			Properties map[string]any `json:"properties"`
		}
		if json.Unmarshal(p.RequestedSchema, &schema) != nil || schema.Type != "object" || schema.Properties == nil || len(schema.Properties) != 0 {
			return false
		}
	}
	persistSession := false
	if len(p.Meta.Persist) > 0 {
		var single string
		var list []string
		if json.Unmarshal(p.Meta.Persist, &single) == nil && single == "session" {
			persistSession = true
		} else if json.Unmarshal(p.Meta.Persist, &list) == nil && slices.Contains(list, "session") {
			persistSession = true
		}
	}
	reqID := NewID()
	s.mu.Lock()
	s.approvals[reqID] = pendingApproval{rpcID: env.ID, method: env.Method}
	s.mu.Unlock()
	summary := strings.TrimSpace(p.Message)
	if summary == "" {
		summary = "Allow this tool call?"
	}
	tool := strings.TrimSpace(p.Meta.ToolName)
	if tool == "" {
		tool = strings.TrimSpace(p.ServerName)
	}
	if tool == "" {
		tool = "MCP"
	}
	options := []string{"allow", "deny"}
	structured := []model.ApprovalOption{{ID: "allow", Label: "Allow", Intent: "allow_once"}}
	if persistSession {
		options = []string{"allow", "always", "deny"}
		structured = append(structured, model.ApprovalOption{ID: "always", Label: "Always allow", Intent: "allow_always"})
	}
	structured = append(structured, model.ApprovalOption{ID: "deny", Label: "Deny", Intent: "reject_once"})
	command := ""
	if len(p.Meta.ToolParams) > 0 && string(bytes.TrimSpace(p.Meta.ToolParams)) != "null" {
		command = TruncateText(string(bytes.TrimSpace(p.Meta.ToolParams)))
	}
	if s.sink != nil {
		s.requestApproval(env.Params, model.Approval{
			ID:                reqID,
			ThreadID:          s.cfg.ThreadID,
			TurnID:            turnID,
			Kind:              "tool_permission",
			Tool:              tool,
			DisplayName:       tool,
			Summary:           summary,
			Command:           command,
			Options:           options,
			StructuredOptions: structured,
			Status:            "pending",
		})
	}
	return true
}

const TeamReadOnly = "team-read-only"

func (s SessionConfig) codexMode(mode string) string {
	if s.PermissionMode == TeamReadOnly {
		return TeamReadOnly
	}
	return mode
}

func applyCodexPolicy(params map[string]any, mode string, guarded, turn bool) {
	guarded = guarded && mode != "plan" && mode != TeamReadOnly
	if guarded {
		defer func() {
			params["approvalPolicy"] = "untrusted"
			params["approvalsReviewer"] = "user"
		}()
	}
	if mode == "own" {
		return
	}
	sandbox, policyType := "read-only", "readOnly"
	params["approvalPolicy"] = "on-request"
	switch mode {
	case "full-access", "full":
		sandbox, policyType = "danger-full-access", "dangerFullAccess"
		params["approvalPolicy"] = "never"
	case "auto":
		sandbox, policyType = "workspace-write", "workspaceWrite"
		params["approvalsReviewer"] = "auto_review"
	case "plan", TeamReadOnly:
		params["approvalPolicy"] = "never"
	default:
		params["approvalsReviewer"] = "user"
	}
	if turn {
		params["sandboxPolicy"] = map[string]any{"type": policyType}
	} else {
		params["sandbox"] = sandbox
	}
}

func (s *codexAppSession) trackPatchPaths(env rpcEnvelope) {
	if env.Method != "item/started" && env.Method != "item/completed" && env.Method != "item/fileChange/patchUpdated" {
		return
	}
	type change struct {
		Path string          `json:"path"`
		Kind json.RawMessage `json:"kind"`
	}
	var p struct {
		ItemID  string   `json:"itemId"`
		Changes []change `json:"changes"`
		Item    struct {
			ID      string   `json:"id"`
			Type    string   `json:"type"`
			Changes []change `json:"changes"`
		} `json:"item"`
	}
	if json.Unmarshal(env.Params, &p) != nil {
		return
	}
	id, changes := p.ItemID, p.Changes
	if env.Method != "item/fileChange/patchUpdated" {
		if p.Item.Type != "fileChange" {
			return
		}
		id, changes = p.Item.ID, p.Item.Changes
	}
	if id == "" {
		return
	}
	var paths []string
	add := func(path string) {
		if canon := CanonicalWorkspacePath(s.cfg.Workspace, path); canon != "" {
			path = canon
		}
		if path != "" && !slices.Contains(paths, path) {
			paths = append(paths, path)
		}
	}
	for _, entry := range changes {
		add(entry.Path)
		var kind struct {
			MovePath string `json:"move_path"`
		}
		_ = json.Unmarshal(entry.Kind, &kind)
		add(kind.MovePath)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if env.Method == "item/completed" {
		delete(s.patchPaths, id)
		return
	}
	if s.patchPaths == nil {
		s.patchPaths = map[string][]string{}
	}
	s.patchPaths[id] = paths
}

func codexPermissionPaths(raw json.RawMessage) []string {
	var permissions struct {
		FileSystem struct {
			Read    []string `json:"read"`
			Write   []string `json:"write"`
			Entries []struct {
				Path struct {
					Type    string `json:"type"`
					Path    string `json:"path"`
					Pattern string `json:"pattern"`
				} `json:"path"`
			} `json:"entries"`
		} `json:"fileSystem"`
	}
	if json.Unmarshal(raw, &permissions) != nil {
		return nil
	}
	seen := map[string]bool{}
	paths := make([]string, 0)
	add := func(path string) {
		path = strings.TrimSpace(path)
		if path != "" && !seen[path] {
			seen[path] = true
			paths = append(paths, path)
		}
	}
	for _, path := range permissions.FileSystem.Read {
		add(path)
	}
	for _, path := range permissions.FileSystem.Write {
		add(path)
	}
	for _, entry := range permissions.FileSystem.Entries {
		switch entry.Path.Type {
		case "path":
			add(entry.Path.Path)
		case "glob_pattern":
			add(entry.Path.Pattern)
		}
	}
	sort.Strings(paths)
	return paths
}

func (s *codexAppSession) SendTurn(ctx context.Context, in TurnInput) error {
	doneCh := make(chan error, 1)
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return errors.New("Session is closed")
	}
	if s.sampleCancel != nil {
		s.sampleCancel()
		s.sampleCancel = nil
	}
	s.activeTurnID = in.TurnID
	s.remoteTurnID = ""
	s.turnDone = doneCh
	s.turnErrors = nil
	s.goalTurns = 0
	s.itemIDs = map[string]string{}
	s.startedItems = map[string]bool{}
	remoteThreadID := s.remoteThreadID
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		s.activeTurnID = ""
		s.remoteTurnID = ""
		s.stopGoalWaitLocked()
		s.turnDone = nil
		s.turnErrors = nil
		s.approvals = map[string]pendingApproval{}
		s.mu.Unlock()
	}()

	input := []map[string]any{{"type": "text", "text": FormatTurnPrompt(in.Prompt, in.Attachments)}}
	for _, a := range in.Attachments {
		if a.Kind == "image" {
			input = append(input, map[string]any{"type": "image", "url": "data:" + a.MimeType + ";base64," + a.Content})
		}
	}
	params := map[string]any{
		"threadId": remoteThreadID,
		"input":    input,
		"cwd":      s.cfg.Workspace,
	}
	applyCodexPolicy(params, s.cfg.codexMode(in.Settings.Mode), s.cfg.Guarded, true)
	if s.cfg.ScratchDir != "" {
		if policy, ok := params["sandboxPolicy"].(map[string]any); ok && policy["type"] == "workspaceWrite" {
			policy["writableRoots"] = append([]string{s.cfg.Workspace, s.cfg.ScratchDir}, s.cfg.outsideFolders()...)
		}
	}
	modelName := in.Model
	if modelName == "" {
		modelName = s.cfg.Model
	}
	if modelName != "" {
		params["model"] = modelName
	}
	if effort := strings.TrimSpace(in.Settings.Effort); effort != "" {
		params["effort"] = effort
	}
	if tier := in.Settings.ServiceTier; tier != "" {
		params["serviceTier"] = tier
	}

	if in.Goal != nil {
		if err := s.startGoal(ctx, remoteThreadID, *in.Goal, params); err != nil {
			return err
		}
	} else if err := s.startTurn(ctx, in.TurnID, remoteThreadID, params); err != nil {
		return err
	}

	select {
	case err := <-doneCh:
		return err
	case <-s.readerDone:
		return errors.New("Codex app-server exited unexpectedly")
	case <-ctx.Done():
		_ = s.Interrupt()
		select {
		case <-doneCh:
		case <-s.readerDone:
		case <-time.After(2 * time.Second):
		}
		return ctx.Err()
	}
}

func (s *codexAppSession) startTurn(ctx context.Context, localTurnID, remoteThreadID string, params map[string]any) error {
	res, err := s.call(ctx, "turn/start", params)
	if err != nil {
		return err
	}
	var started struct {
		Turn struct {
			ID string `json:"id"`
		} `json:"turn"`
	}
	if json.Unmarshal(res, &started) != nil || started.Turn.ID == "" {
		_ = s.Interrupt()
		return errors.New("Provider returned no turn identifier")
	}
	s.mu.Lock()
	s.remoteTurnID = started.Turn.ID
	s.strayTurnID = ""
	s.mu.Unlock()
	if err := s.rememberGoalTurn(localTurnID, remoteThreadID, started.Turn.ID); err != nil {
		_ = s.Interrupt()
		return err
	}
	return nil
}

func (s *codexAppSession) Interrupt() error {
	s.mu.Lock()
	tid := s.remoteThreadID
	closed := s.closed
	pursuing := s.goalWaiting || s.goal != nil && s.goal.Status == model.GoalActive
	s.mu.Unlock()
	if closed || tid == "" {
		return nil
	}
	defer s.stopTurnChildren()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if pursuing {
		_ = s.StopGoal(ctx, false)
	}
	s.mu.Lock()
	turnID := s.remoteTurnID
	s.mu.Unlock()
	if pursuing && turnID == "" {
		return nil
	}
	_, err := s.call(ctx, "turn/interrupt", map[string]any{
		"threadId": tid,
		"turnId":   turnID,
	})
	return err
}

func (s *codexAppSession) RespondApproval(requestID string, d Decision) error {
	defer s.clearChildNeedsYou()
	s.mu.Lock()
	pending, ok := s.approvals[requestID]
	if ok {
		delete(s.approvals, requestID)
		if pending.group != nil {
			group := pending.group
			if len(d.Answers) > 0 && len(pending.questions) > 0 {
				byID := map[string]model.QuestionAnswer{}
				for _, ans := range d.Answers {
					byID[ans.QuestionID] = ans
				}
				for _, q := range pending.questions {
					values := []string{}
					if ans, exists := byID[q.ID]; exists {
						for _, oid := range ans.OptionIDs {
							for _, opt := range q.Options {
								if opt.ID == oid || opt.Label == oid {
									values = append(values, opt.Label)
									break
								}
							}
						}
						if strings.TrimSpace(ans.Other) != "" {
							values = append(values, strings.TrimSpace(ans.Other))
						}
					}
					group.answers[q.ID] = map[string]any{"answers": values}
				}
			} else {
				values := []string{}
				if answer, ok := strings.CutPrefix(d.Action, "answer:"); ok {
					values = append(values, answer)
				}
				group.answers[pending.question] = map[string]any{"answers": values}
			}
			group.remaining--
			done := group.remaining <= 0
			s.mu.Unlock()
			if done {
				return s.writeJSON(map[string]any{"jsonrpc": "2.0", "id": pending.rpcID, "result": map[string]any{"answers": group.answers}})
			}
			return nil
		}
	}
	s.mu.Unlock()
	if !ok {
		return errors.New("Approval request is no longer pending")
	}
	mapped := "decline"
	switch d.Action {
	case "allow":
		mapped = "accept"
	case "always":
		mapped = "acceptForSession"
	}
	result := map[string]any{"decision": mapped}
	switch pending.method {
	case "item/permissions/requestApproval":
		permissions := map[string]any{}
		if d.Action != "deny" && len(pending.permissions) > 0 {
			_ = json.Unmarshal(pending.permissions, &permissions)
		}
		if d.Action == "deny" {
			result = map[string]any{"permissions": map[string]any{}, "scope": "turn"}
		} else {
			scope := "turn"
			if d.Action == "always" {
				scope = "session"
			}
			result = map[string]any{"permissions": permissions, "scope": scope}
		}
	case "mcpServer/elicitation/request":
		switch d.Action {
		case "allow":
			result = map[string]any{"action": "accept", "content": nil, "_meta": nil}
		case "always":
			result = map[string]any{"action": "accept", "content": nil, "_meta": map[string]any{"persist": "session"}}
		default:
			result = map[string]any{"action": "cancel", "content": nil, "_meta": map[string]any{"codex_approval_cancellation_reason": "user"}}
		}
	}
	if err := s.writeJSON(map[string]any{
		"jsonrpc": "2.0",
		"id":      pending.rpcID,
		"result":  result,
	}); err != nil {
		return err
	}
	if s.sink != nil {
		s.sink.ApprovalResolved(requestID, d.Action)
	}
	return nil
}

func (s *codexAppSession) Steer(ctx context.Context, in TurnInput) error {
	s.mu.Lock()
	tid, turn, local := s.remoteThreadID, s.remoteTurnID, s.activeTurnID
	s.mu.Unlock()
	if turn == "" || local != in.TurnID {
		return errors.New("The active turn changed")
	}
	input := []map[string]any{{"type": "text", "text": FormatTurnPrompt(in.Prompt, in.Attachments)}}
	for _, a := range in.Attachments {
		if a.Kind == "image" {
			input = append(input, map[string]any{"type": "image", "url": "data:" + a.MimeType + ";base64," + a.Content})
		}
	}
	_, err := s.call(ctx, "turn/steer", map[string]any{"threadId": tid, "expectedTurnId": turn, "input": input})
	return err
}

func (s *codexAppSession) Compact() error {
	s.mu.Lock()
	tid := s.remoteThreadID
	closed := s.closed
	s.mu.Unlock()
	if closed || tid == "" {
		return errors.New("Codex thread is not active")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	_, err := s.call(ctx, "thread/compact/start", map[string]any{"threadId": tid})
	return err
}

func (s *codexAppSession) Rollback(ctx context.Context, beforeTurnID string) error {
	if beforeTurnID == "" {
		return nil
	}
	s.mu.Lock()
	tid := s.remoteThreadID
	remoteTurn := s.turns[beforeTurnID]
	closed := s.closed
	s.mu.Unlock()
	if closed || tid == "" {
		return errors.New("Codex thread is not active")
	}
	if s.cfg.Turns != nil {
		var err error
		remoteTurn, err = s.cfg.Turns.ProviderTurn(beforeTurnID, tid)
		if err != nil {
			return err
		}
	}
	if remoteTurn == "" {
		return errors.New("Provider turn for this checkpoint is unavailable")
	}
	_, err := s.call(ctx, "thread/revert", map[string]any{
		"threadId":     tid,
		"beforeTurnId": remoteTurn,
	})
	return err
}

func (s *codexAppSession) reusable(cfg SessionConfig) bool {
	s.mu.Lock()
	remote := s.remoteThreadID
	closed := s.closed
	s.mu.Unlock()
	if closed {
		return false
	}
	select {
	case <-s.processDone:
		return false
	case <-s.readerDone:
		return false
	default:
	}
	remoteMatch := cfg.RemoteID == "" || remote == "" || remote == cfg.RemoteID
	return remoteMatch && cfg.Guarded == s.cfg.Guarded && (cfg.PermissionMode == TeamReadOnly) == (s.cfg.PermissionMode == TeamReadOnly) && maps.Equal(cfg.LaunchEnv, s.cfg.LaunchEnv) && s.cfg.Binary == cfg.Binary && slices.Equal(s.cfg.Args, cfg.Args) && (s.cfg.PermissionMode == "own") == (cfg.PermissionMode == "own") && s.cfg.TrustedProject == cfg.TrustedProject && reflect.DeepEqual(cfg.MCPServers, s.cfg.MCPServers)
}

func (s *codexAppSession) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	s.mu.Unlock()

	_ = s.stdin.Close()
	select {
	case <-s.processDone:
	case <-time.After(300 * time.Millisecond):
		if s.cmd.Process != nil {
			_ = killProcessGroup(s.cmd.Process)
		}
	}
	<-s.processDone
	return nil
}

func (s *codexAppSession) ProcessLiveness() string {
	select {
	case <-s.processDone:
		return "exited"
	default:
		return "alive"
	}
}

type codexExecSession struct {
	cfg      SessionConfig
	sink     Sink
	mu       sync.Mutex
	remoteID string
	cancel   context.CancelFunc
}

func (s *codexExecSession) SendTurn(ctx context.Context, in TurnInput) error {
	mode := s.cfg.codexMode(in.Settings.Mode)
	if s.cfg.Guarded && mode != TeamReadOnly && mode != "plan" {
		return errors.New("Agent rules require Codex app-server. Update Codex or remove the rules for this project.")
	}
	if mode != TeamReadOnly && mode != "plan" && mode != "full" && mode != "full-access" {
		return errors.New("Default permissions require Codex app-server to show approval requests. Update Codex or choose Read-only to inspect this project.")
	}
	turnCtx, cancel := context.WithCancel(ctx)
	s.mu.Lock()
	if s.remoteID == "" {
		s.remoteID = s.cfg.RemoteID
	}
	remoteID := s.remoteID
	s.cancel = cancel
	s.mu.Unlock()
	defer func() {
		cancel()
		s.mu.Lock()
		s.cancel = nil
		s.mu.Unlock()
	}()

	sandbox := "workspace-write"
	switch mode {
	case "plan", TeamReadOnly:
		sandbox = "read-only"
	case "full-access", "full":
		sandbox = "danger-full-access"
	}
	args := append(append([]string{}, s.cfg.Args...), "exec")
	if s.cfg.TrustedProject {
		args = append(args, "-c", CodexFolderTrustOverride(s.cfg.Workspace))
	}
	if effort := in.Settings.Effort; effort != "" {
		args = append(args, "-c", fmt.Sprintf("model_reasoning_effort=%q", effort))
	}
	if tier := in.Settings.ServiceTier; tier != "" {
		args = append(args, "-c", fmt.Sprintf("service_tier=%q", tier))
	}
	for _, override := range codexMCPOverrides(s.cfg.MCPServers) {
		args = append(args, "-c", override)
	}
	if remoteID != "" {
		args = append(args, "resume")
	}
	args = append(args, "--json", "-c", fmt.Sprintf(`sandbox_mode=%q`, sandbox), "-c", `approval_policy="never"`)
	modelName := in.Model
	if modelName == "" {
		modelName = s.cfg.Model
	}
	if modelName != "" {
		args = append(args, "--model", modelName)
	}
	for _, a := range in.Attachments {
		if a.Kind != "image" {
			continue
		}
		data, err := base64.StdEncoding.DecodeString(a.Content)
		if err != nil {
			return err
		}
		f, err := os.CreateTemp("", "soviff-image-*")
		if err != nil {
			return err
		}
		defer os.Remove(f.Name())
		_, err = f.Write(data)
		closeErr := f.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		args = append(args, "--image", f.Name())
	}
	if remoteID != "" {
		args = append(args, remoteID)
	}
	args = append(args, "-")

	cmd := CommandContext(turnCtx, s.cfg.Binary, args...)
	cmd.Dir = s.cfg.Workspace
	cmd.Stdin = strings.NewReader(FormatTurnPrompt(in.Prompt, in.Attachments))
	cmd.Env = s.cfg.Env
	setProcessGroup(cmd)
	cmd.Cancel = func() error {
		return killProcessGroup(cmd.Process)
	}
	cmd.WaitDelay = 3 * time.Second

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderr bytes.Buffer
	var stderrMu sync.Mutex
	cmd.Stderr = &boundedStderr{buf: &stderr, mu: &stderrMu, max: 16000}

	if err := startAgentProcess(cmd); err != nil {
		return err
	}

	failed := false
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 64*1024), 2*1024*1024)
	for scanner.Scan() {
		line := scanner.Bytes()
		var ev struct {
			Type     string `json:"type"`
			ThreadID string `json:"thread_id"`
			Item     struct {
				Type    string `json:"type"`
				Text    string `json:"text"`
				Command string `json:"command"`
				Output  string `json:"aggregated_output"`
				Changes []struct {
					Path string `json:"path"`
					Kind string `json:"kind"`
				} `json:"changes"`
			} `json:"item"`
		}
		if json.Unmarshal(line, &ev) != nil {
			continue
		}
		if ev.ThreadID != "" {
			s.mu.Lock()
			s.remoteID = ev.ThreadID
			s.mu.Unlock()
			if s.sink != nil {
				s.sink.RemoteID(ev.ThreadID)
			}
		}
		switch ev.Type {
		case "item.completed":
			switch ev.Item.Type {
			case "agent_message":
				s.emitItem(in.TurnID, model.ItemAssistantMessage, model.ItemCompleted, model.MessagePayload{
					Text:         ev.Item.Text,
					ProviderName: s.cfg.ProviderName,
				})
			case "command_execution":
				s.emitItem(in.TurnID, model.ItemCommand, model.ItemCompleted, model.CommandPayload{
					Command: ev.Item.Command,
					Output:  TruncateText(ev.Item.Output),
				})
			case "file_change":
				for _, ch := range ev.Item.Changes {
					canon := CanonicalWorkspacePath(s.cfg.Workspace, ch.Path)
					if canon == "" {
						continue
					}
					s.emitItem(in.TurnID, model.ItemFileChange, model.ItemCompleted, model.FileChangePayload{
						Changes: []model.FileChangeEntry{{Path: canon, Kind: ch.Kind}},
					})
				}
			}
		case "error", "turn.failed":
			failed = true
			if s.sink != nil {
				s.sink.Error(in.TurnID, string(line), "", "")
			}
		}
	}
	runErr := cmd.Wait()
	if turnCtx.Err() != nil {
		return turnCtx.Err()
	}
	if runErr != nil {
		stderrMu.Lock()
		errText := strings.TrimSpace(stderr.String())
		stderrMu.Unlock()
		return fmt.Errorf("%s: %w\n%s", s.cfg.ProviderName, runErr, errText)
	}
	if failed {
		return errors.New(s.cfg.ProviderName + " reported a failed turn")
	}
	return nil
}

func (s *codexExecSession) emitItem(turnID string, kind model.ItemKind, status model.ItemStatus, payload any) {
	if s.sink == nil {
		return
	}
	b, _ := json.Marshal(payload)
	it := model.Item{
		ID:      NewID(),
		TurnID:  turnID,
		Kind:    kind,
		Status:  status,
		Payload: b,
	}
	s.sink.ItemStarted(it)
	s.sink.ItemCompleted(it)
}

func (s *codexExecSession) Interrupt() error {
	s.mu.Lock()
	cancel := s.cancel
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	return nil
}

func (s *codexExecSession) RespondApproval(requestID string, d Decision) error {
	return ErrUnsupported
}

func (s *codexExecSession) Compact() error {
	return ErrUnsupported
}

func (s *codexExecSession) Close() error {
	return s.Interrupt()
}

func (s *codexAppSession) ForkChat(ctx context.Context, turn string) (string, error) {
	s.mu.Lock()
	tid := s.remoteThreadID
	s.mu.Unlock()
	remote, err := s.lastChatTurnID(turn, tid)
	if err != nil {
		return "", err
	}
	params := map[string]any{"threadId": tid, "lastTurnId": remote, "cwd": s.cfg.Workspace}
	if s.cfg.Model != "" {
		params["model"] = s.cfg.Model
	}
	applyCodexPolicy(params, s.cfg.PermissionMode, s.cfg.Guarded, false)
	result, err := s.call(ctx, "thread/fork", params)
	if err != nil {
		return "", err
	}
	var response struct{ Thread struct{ ID string } }
	if err = json.Unmarshal(result, &response); err != nil || response.Thread.ID == "" || response.Thread.ID == tid {
		return "", errors.New("Provider did not return a forked thread")
	}
	return response.Thread.ID, nil
}

func ProbeCodex(ctx context.Context, binary string, env []string) (json.RawMessage, error) {
	s, err := openCodexConnection(ctx, SessionConfig{Binary: binary, Env: env}, nil, []string{"app-server"}, true)
	if err != nil {
		return nil, err
	}
	defer s.Close()
	return s.call(ctx, "account/rateLimits/read", map[string]any{})
}

func ResetCodexUsage(ctx context.Context, binary string, env []string, key, creditID string, count int, retry bool, begin func() error) (string, json.RawMessage, error) {
	s, err := openCodexConnection(ctx, SessionConfig{Binary: binary, Env: env}, nil, []string{"app-server"}, true)
	if err != nil {
		return "", nil, err
	}
	defer s.Close()

	params := map[string]string{"idempotencyKey": key}
	if creditID != "" {
		params["creditId"] = creditID
	} else if !retry {
		raw, err := s.call(ctx, "account/rateLimits/read", map[string]any{})
		if err != nil {
			return "", nil, err
		}
		credits := usage.ParseCodexResetCredits(raw)
		if credits == nil || credits.AvailableCount != count {
			return "offerChanged", raw, nil
		}
	}
	if err := begin(); err != nil {
		return "", nil, err
	}

	callCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	raw, err := s.call(callCtx, "account/rateLimitResetCredit/consume", params)
	if err != nil {
		return "", nil, err
	}
	var response struct {
		Outcome string `json:"outcome"`
	}
	if err := json.Unmarshal(raw, &response); err != nil {
		return "", nil, err
	}
	switch response.Outcome {
	case "reset", "alreadyRedeemed", "nothingToReset", "noCredit":
		raw, _ = s.call(ctx, "account/rateLimits/read", map[string]any{})
		return response.Outcome, raw, nil
	default:
		return "", nil, errors.New("Codex returned an unknown usage reset result")
	}
}
