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
	"os"
	"os/exec"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/orchestrator"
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
		Images:        true,
		Rollback:      true,
	}
}

func (a *CodexAdapter) Open(ctx context.Context, cfg SessionConfig, sink Sink) (Session, error) {
	args := append([]string{}, cfg.Args...)
	for _, override := range codexMCPOverrides(cfg.MCPServers) {
		args = append(args, "-c", override)
	}
	args = append(args, "app-server")
	if cfg.TrustedProject {
		args = append(args, "-c", fmt.Sprintf("projects.%q.trust_level=\"trusted\"", cfg.Workspace))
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
	group       *questionAnswers
	rpcID       json.RawMessage
	method      string
	permissions json.RawMessage
}

type codexAppSession struct {
	cfg            SessionConfig
	sink           Sink
	cmd            *exec.Cmd
	stdin          io.WriteCloser
	writeMu        sync.Mutex
	nextID         atomic.Int64
	mu             sync.Mutex
	pending        map[int64]pendingRPC
	approvals      map[string]pendingApproval
	quotaReset     [2]int64
	remoteThreadID string
	activeTurnID   string
	remoteTurnID   string
	turns          map[string]string
	turnDone       chan error
	itemIDs        map[string]string
	startedItems   map[string]bool
	stderr         bytes.Buffer
	readerDone     chan struct{}
	processDone    chan struct{}
	closed         bool
}

func openCodexAppServer(ctx context.Context, cfg SessionConfig, sink Sink, args []string) (*codexAppSession, error) {
	return openCodexConnection(ctx, cfg, sink, args, false)
}

func openCodexConnection(ctx context.Context, cfg SessionConfig, sink Sink, args []string, probe bool) (*codexAppSession, error) {
	cmd := exec.Command(cfg.Binary, args...)
	cmd.Dir = cfg.Workspace
	cmd.Env = cfg.Env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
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
	if err := cmd.Start(); err != nil {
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
			"name":    "hunklo",
			"title":   "Hunklo",
			"version": "0.1.0",
		},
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
		case "HUNKLO_CLI_COMMAND", "HUNKLO_RUNTIME_SOCKET", "HUNKLO_CALLER_TOKEN":
			shell["shell_environment_policy.set."+k] = v
		}
	}
	if len(shell) > 0 {
		params["config"] = shell
	}
	applyCodexPolicy(params, s.cfg.PermissionMode, false)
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
	}
	if json.Unmarshal(res, &parsed) != nil {
		return errors.New("Invalid thread response from Codex app-server")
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
	id := s.nextID.Add(1)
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

	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var env rpcEnvelope
		if json.Unmarshal(line, &env) != nil {
			continue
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
			continue
		}
		if hasID && env.Method != "" {
			s.handleServerRequest(env)
			continue
		}
		if env.Method != "" {
			s.handleNotification(env)
		}
	}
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
	var base struct {
		ID               string   `json:"id"`
		Type             string   `json:"type"`
		Text             string   `json:"text"`
		Command          string   `json:"command"`
		Cwd              string   `json:"cwd"`
		AggregatedOutput string   `json:"aggregatedOutput"`
		Output           string   `json:"output"`
		ExitCode         *int     `json:"exitCode"`
		Status           string   `json:"status"`
		Query            string   `json:"query"`
		Server           string   `json:"server"`
		Tool             string   `json:"tool"`
		Summary          []string `json:"summary"`
		Content          []string `json:"content"`
		Changes          []struct {
			Path string          `json:"path"`
			Diff string          `json:"diff"`
			Kind json.RawMessage `json:"kind"`
		} `json:"changes"`
	}
	if json.Unmarshal(raw, &base) != nil || base.Type == "" {
		return model.Item{}, false
	}
	if base.Type == "userMessage" || base.Type == "enteredReviewMode" || base.Type == "exitedReviewMode" || base.Type == "contextCompaction" {
		return model.Item{}, false
	}
	localID := s.localItemID(base.ID)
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
		var call struct {
			Tool, Prompt string
			AgentsStates map[string]struct{ Status, Message string }
		}
		_ = json.Unmarshal(raw, &call)
		payload, _ := json.Marshal(call)
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemSubagent, Status: itemStatus, Payload: payload}, true
	case "agentMessage":
		b, _ := json.Marshal(model.MessagePayload{
			Text:         TruncateText(base.Text),
			ProviderName: s.cfg.ProviderName,
		})
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemAssistantMessage, Status: itemStatus, Payload: b}, true

	case "reasoning":
		text := strings.Join(base.Content, "\n")
		summary := strings.Join(base.Summary, "\n")
		if text == "" {
			text = base.Text
		}
		b, _ := json.Marshal(model.ReasoningPayload{
			Text:    TruncateText(text),
			Summary: TruncateText(summary),
		})
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemReasoning, Status: itemStatus, Payload: b}, true

	case "commandExecution":
		out := base.AggregatedOutput
		if out == "" {
			out = base.Output
		}
		b, _ := json.Marshal(model.CommandPayload{
			Command:  base.Command,
			Cwd:      base.Cwd,
			Output:   TruncateText(out),
			ExitCode: base.ExitCode,
		})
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
		b, _ := json.Marshal(model.MCPToolPayload{
			Server: base.Server,
			Tool:   base.Tool,
			Output: TruncateText(base.Output),
		})
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemMCPTool, Status: itemStatus, Payload: b}, true

	case "webSearch":
		b, _ := json.Marshal(model.WebPayload{Query: base.Query})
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

func (s *codexAppSession) handleNotification(env rpcEnvelope) {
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
			RateLimits struct{ Primary, Secondary *window }
		}
		if json.Unmarshal(env.Params, &p) == nil {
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
				s.mu.Lock()
				s.startedItems[it.ID] = true
				s.mu.Unlock()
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
				if s.sink != nil {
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
			s.ensureStarted(turnID, localID, model.ItemCommand, model.CommandPayload{})
			if s.sink != nil {
				s.sink.ItemDelta(turnID, localID, p.Delta)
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
				steps = append(steps, model.PlanStep{Text: st.Step, Status: st.Status})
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
			u := model.Usage{
				InputTokens:   p.TokenUsage.Total.InputTokens,
				OutputTokens:  p.TokenUsage.Total.OutputTokens,
				CachedTokens:  p.TokenUsage.Total.CachedInputTokens,
				ContextTokens: ctxTokens,
				ContextWindow: p.TokenUsage.ModelContextWindow,
				CostKnown:     false,
			}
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
		var turnErr error
		switch strings.ToLower(p.Turn.Status) {
		case "failed":
			msg := "Codex turn failed"
			if p.Turn.Error != nil && p.Turn.Error.Message != "" {
				msg = p.Turn.Error.Message
			}
			if p.Turn.Error != nil && strings.Contains(string(p.Turn.Error.CodexErrorInfo), "usageLimitExceeded") {
				msg = "usage limit: " + msg
			}
			turnErr = errors.New(msg)
			reset := max(s.quotaReset[0], s.quotaReset[1])
			if reset > time.Now().Unix() {
				class := orchestrator.ClassifyError(turnErr, time.Now())
				if class.Code == "usage_limit" && class.ResetAt == "" {
					turnErr = fmt.Errorf("%s (resets at %s)", msg, time.Unix(reset, 0).UTC().Format(time.RFC3339))
				}
			}
		case "interrupted":
			turnErr = context.Canceled
		}
		s.mu.Lock()
		ch := s.turnDone
		s.mu.Unlock()
		if ch != nil {
			select {
			case ch <- turnErr:
			default:
			}
		}

	case "error":
		var p struct {
			WillRetry bool `json:"willRetry"`
			Error     struct {
				Message        string          `json:"message"`
				CodexErrorInfo json.RawMessage `json:"codexErrorInfo"`
			} `json:"error"`
		}
		if json.Unmarshal(env.Params, &p) == nil && !p.WillRetry {
			msg := p.Error.Message
			if msg == "" {
				msg = "Codex reported an error"
			}
			code := strings.Trim(string(p.Error.CodexErrorInfo), `"`)
			if s.sink != nil {
				s.sink.Error(turnID, msg, code, "")
			}
		}
	}
}

func (s *codexAppSession) handleServerRequest(env rpcEnvelope) {
	turnID := s.currentTurnID()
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
		summary := p.Reason
		if summary == "" {
			summary = "Run command: " + p.Command
		}
		if s.sink != nil {
			s.sink.ApprovalRequested(model.Approval{
				ID:       reqID,
				ThreadID: s.cfg.ThreadID,
				TurnID:   turnID,
				ItemID:   s.localItemID(p.ItemID),
				Kind:     "command",
				Tool:     "Bash",
				Summary:  summary,
				Command:  p.Command,
				Options:  []string{"allow", "deny", "always"},
				Status:   "pending",
			})
		}

	case "item/tool/requestUserInput":
		var p struct {
			Questions []struct {
				ID, Question string
				Options      []struct{ Label string }
			}
		}
		if json.Unmarshal(env.Params, &p) != nil || len(p.Questions) == 0 || s.sink == nil {
			_ = s.writeJSON(map[string]any{"jsonrpc": "2.0", "id": env.ID, "result": map[string]any{"answers": map[string]any{}}})
			return
		}
		group := &questionAnswers{remaining: len(p.Questions), answers: map[string]any{}}
		for _, q := range p.Questions {
			id := NewID()
			s.mu.Lock()
			s.approvals[id] = pendingApproval{rpcID: env.ID, method: env.Method, question: q.ID, group: group}
			s.mu.Unlock()
			options := []string{}
			for _, o := range q.Options {
				options = append(options, o.Label)
			}
			s.sink.ApprovalRequested(model.Approval{ID: id, ThreadID: s.cfg.ThreadID, TurnID: turnID, Kind: "question", Summary: q.Question, Options: options, Status: "pending"})
		}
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
		summary := p.Reason
		if summary == "" {
			summary = "Apply file changes"
		}
		if s.sink != nil {
			s.sink.ApprovalRequested(model.Approval{
				ID:       reqID,
				ThreadID: s.cfg.ThreadID,
				TurnID:   turnID,
				ItemID:   s.localItemID(p.ItemID),
				Kind:     "file_change",
				Tool:     "Write",
				Summary:  summary,
				Paths:    paths,
				Options:  []string{"allow", "deny", "always"},
				Status:   "pending",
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
		if len(paths) == 1 {
			options = append(options, "always")
		}
		if s.sink != nil {
			s.sink.ApprovalRequested(model.Approval{
				ID:       reqID,
				ThreadID: s.cfg.ThreadID,
				TurnID:   turnID,
				ItemID:   s.localItemID(p.ItemID),
				Kind:     "permissions",
				Tool:     "permissions",
				Summary:  summary,
				Paths:    paths,
				Options:  options,
				Status:   "pending",
			})
		}
	}
}

func applyCodexPolicy(params map[string]any, mode string, turn bool) {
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
	case "plan":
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
	s.activeTurnID = in.TurnID
	s.remoteTurnID = ""
	s.turnDone = doneCh
	s.itemIDs = map[string]string{}
	s.startedItems = map[string]bool{}
	remoteThreadID := s.remoteThreadID
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		s.activeTurnID = ""
		s.remoteTurnID = ""
		s.turnDone = nil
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
	applyCodexPolicy(params, in.Settings.Mode, true)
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
	if s.cfg.Turns == nil && s.turns[in.TurnID] == "" {
		s.turns[in.TurnID] = started.Turn.ID
	}
	s.mu.Unlock()
	if s.cfg.Turns != nil {
		if err := s.cfg.Turns.SaveProviderTurn(in.TurnID, remoteThreadID, started.Turn.ID); err != nil {
			_ = s.Interrupt()
			return fmt.Errorf("Save provider turn for rollback: %w", err)
		}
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

func (s *codexAppSession) Interrupt() error {
	s.mu.Lock()
	tid := s.remoteThreadID
	turnID := s.remoteTurnID
	closed := s.closed
	s.mu.Unlock()
	if closed || tid == "" {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_, err := s.call(ctx, "turn/interrupt", map[string]any{
		"threadId": tid,
		"turnId":   turnID,
	})
	return err
}

func (s *codexAppSession) RespondApproval(requestID string, d Decision) error {
	s.mu.Lock()
	pending, ok := s.approvals[requestID]
	if ok {
		delete(s.approvals, requestID)
		if pending.group != nil {
			group := pending.group
			values := []string{}
			if answer, ok := strings.CutPrefix(d.Action, "answer:"); ok {
				values = append(values, answer)
			}
			group.answers[pending.question] = map[string]any{"answers": values}
			group.remaining--
			done := group.remaining == 0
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
		mapped = "accept"
	}
	result := map[string]any{"decision": mapped}
	if pending.method == "item/permissions/requestApproval" {
		permissions := map[string]any{}
		if d.Action != "deny" && len(pending.permissions) > 0 {
			_ = json.Unmarshal(pending.permissions, &permissions)
		}
		if d.Action == "deny" {
			result = map[string]any{"permissions": map[string]any{}, "scope": "turn"}
		} else {
			result = map[string]any{"permissions": permissions, "scope": "turn"}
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
	return maps.Equal(cfg.LaunchEnv, s.cfg.LaunchEnv) && s.cfg.Binary == cfg.Binary && slices.Equal(s.cfg.Args, cfg.Args) && (s.cfg.PermissionMode == "own") == (cfg.PermissionMode == "own") && s.cfg.TrustedProject == cfg.TrustedProject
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
			_ = syscall.Kill(-s.cmd.Process.Pid, syscall.SIGKILL)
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
	if in.Settings.Mode != "plan" && in.Settings.Mode != "full" && in.Settings.Mode != "full-access" {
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
	switch in.Settings.Mode {
	case "plan":
		sandbox = "read-only"
	case "full-access", "full":
		sandbox = "danger-full-access"
	}
	args := append(append([]string{}, s.cfg.Args...), "exec")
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
		f, err := os.CreateTemp("", "hunklo-image-*")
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

	cmd := exec.CommandContext(turnCtx, s.cfg.Binary, args...)
	cmd.Dir = s.cfg.Workspace
	cmd.Stdin = strings.NewReader(FormatTurnPrompt(in.Prompt, in.Attachments))
	cmd.Env = s.cfg.Env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return os.ErrProcessDone
		}
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
	cmd.WaitDelay = 3 * time.Second

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderr bytes.Buffer
	var stderrMu sync.Mutex
	cmd.Stderr = &boundedStderr{buf: &stderr, mu: &stderrMu, max: 16000}

	if err := cmd.Start(); err != nil {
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
					Text:         TruncateText(ev.Item.Text),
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
	remote, err := s.chatTurnID(turn, tid)
	if err != nil {
		return "", err
	}
	params := map[string]any{"threadId": tid, "lastTurnId": remote, "cwd": s.cfg.Workspace}
	if s.cfg.Model != "" {
		params["model"] = s.cfg.Model
	}
	applyCodexPolicy(params, s.cfg.PermissionMode, false)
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
