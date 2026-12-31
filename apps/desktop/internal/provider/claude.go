package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"io"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type ClaudeAdapter struct{}

func NewClaudeAdapter() *ClaudeAdapter { return &ClaudeAdapter{} }

func (*ClaudeAdapter) ID() string { return "claude" }

func (*ClaudeAdapter) Capabilities(string) Capabilities {
	return Capabilities{Modes: []string{"ask", "accept-edits", "full-access", "own"}, Approvals: true, Interrupt: true, Resume: true, StreamText: true, Usage: true, ContextWindow: true, Cost: true, Plan: true, Compact: true, Images: true, Goal: true}
}

func (*ClaudeAdapter) Open(_ context.Context, cfg SessionConfig, sink Sink) (Session, error) {
	return &claudeSession{cfg: cfg, sink: sink, remoteID: cfg.RemoteID, goal: promptGoal{goal: cfg.Goal}}, nil
}

type claudeSession struct {
	pid          atomic.Int64
	steerProcess *claudeProcess
	lastUsage    model.Usage
	cfg          SessionConfig
	sink         Sink
	runMu        sync.Mutex
	mu           sync.Mutex
	turnID       string
	remoteID     string
	cancel       context.CancelFunc
	closed       bool
	approvals    map[string]chan Decision
	prompted     map[claudePermission]int
	proc         *claudeProcess
	liveProc     *claudeProcess
	retries      retryNotice
	procMu       sync.Mutex
	run          *claudeRun
	held         []claudeFrame
	holdTimer    *time.Timer
	lastTurnID   string
	uuidResults  bool
	tasks        map[string]*claudeTask
	agents       map[string]*claudeAgent
	detached     map[string]*claudeDetached
	agentTimer   *time.Timer
	goal         promptGoal
}

func (s *claudeSession) ProcessLiveness() string {
	if s.pid.Load() > 0 {
		return "alive"
	}
	return "unverifiable"
}

func (s *claudeSession) reusable(cfg SessionConfig) bool {
	return maps.Equal(cfg.LaunchEnv, s.cfg.LaunchEnv) && cfg.Binary == s.cfg.Binary && slices.Equal(cfg.Args, s.cfg.Args) && cfg.Model == s.cfg.Model && slices.Equal(cfg.EffortLevels, s.cfg.EffortLevels) && reflect.DeepEqual(cfg.Permissions, s.cfg.Permissions) && reflect.DeepEqual(cfg.MCPServers, s.cfg.MCPServers)
}

type claudeProfile struct {
	mode, model, effort, speed string
	suggestions                bool
}

type claudeProcess struct {
	closing atomic.Bool
	writeMu sync.Mutex
	profile claudeProfile
	stdin   io.WriteCloser
	cancel  context.CancelFunc
	frames  chan claudeFrame
	done    chan struct{}
	err     error
}

func (p *claudeProcess) close() {
	p.closing.Store(true)
	_ = p.stdin.Close()
	select {
	case <-p.done:
	case <-time.After(time.Second):
		p.cancel()
		<-p.done
	}
}

func claudeFastModeArgs(args []string, cwd string, fast bool) ([]string, error) {
	settings := map[string]json.RawMessage{}
	var result []string
	for i := 0; i < len(args); i++ {
		name, value, inline := strings.Cut(args[i], "=")
		if name != "--settings" {
			result = append(result, args[i])
			continue
		}
		if !inline {
			if i+1 == len(args) {
				return nil, errors.New("--settings requires a JSON object or a path")
			}
			i++
			value = args[i]
		}
		data := []byte(value)
		if !strings.HasPrefix(strings.TrimSpace(value), "{") {
			if !filepath.IsAbs(value) {
				value = filepath.Join(cwd, value)
			}
			var err error
			data, err = os.ReadFile(value)
			if err != nil {
				return nil, fmt.Errorf("Read Claude settings: %w", err)
			}
		}
		if err := json.Unmarshal(data, &settings); err != nil {
			return nil, fmt.Errorf("Read Claude settings: %w", err)
		}
		if settings == nil {
			settings = map[string]json.RawMessage{}
		}
	}
	settings["fastMode"], _ = json.Marshal(fast)
	data, err := json.Marshal(settings)
	if err != nil {
		return nil, err
	}
	return append(result, "--settings", string(data)), nil
}

var claudePromptSuggestionsSupport sync.Map
var claudeHelpTimeout = 2 * time.Second

func claudeSupportsPromptSuggestions(bin string) bool {
	if bin == "" {
		return false
	}
	if cached, ok := claudePromptSuggestionsSupport.Load(bin); ok {
		return cached.(bool)
	}
	ctx, cancel := context.WithTimeout(context.Background(), claudeHelpTimeout)
	defer cancel()
	out, _ := CommandContext(ctx, bin, "--help").CombinedOutput()
	supported := strings.Contains(string(out), "--prompt-suggestions")
	if supported || ctx.Err() == nil {
		claudePromptSuggestionsSupport.Store(bin, supported)
	}
	return supported
}

func (s *claudeSession) start(profile claudeProfile) (*claudeProcess, error) {
	tools := "Read,Edit,Write,NotebookEdit,Glob,Grep,TodoWrite,Bash,WebSearch,WebFetch,AskUserQuestion,EnterPlanMode,ExitPlanMode,Skill,Agent,Task"
	args := append(append([]string{}, s.cfg.Args...), "--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages")
	if profile.suggestions && claudeSupportsPromptSuggestions(s.cfg.Binary) && !slices.Contains(args, "--prompt-suggestions") {
		args = append(args, "--prompt-suggestions")
	}
	if profile.speed != "" {
		var err error
		args, err = claudeFastModeArgs(args, s.cfg.Workspace, profile.speed == "fast")
		if err != nil {
			return nil, err
		}
	}
	switch profile.mode {
	case "plan":
		tools = "Read,Glob,Grep,TodoWrite,WebSearch,WebFetch,AskUserQuestion,ExitPlanMode,Skill,Agent,Task"
		args = append(args, "--permission-mode", "plan")
	case "accept-edits":
		args = append(args, "--permission-mode", "acceptEdits")
	case "auto":
		args = append(args, "--permission-mode", "auto")
	case "full", "full-access":
		args = append(args, "--dangerously-skip-permissions")
	case "own":
	default:
		args = append(args, "--permission-mode", "default")
	}
	allowed, disallowed := claudeToolRules(s.cfg)
	if len(allowed) > 0 {
		args = append(args, "--allowedTools", strings.Join(allowed, ","))
	}
	if len(disallowed) > 0 {
		args = append(args, "--disallowedTools", strings.Join(disallowed, ","))
	}
	var bridge *permissionPromptServer
	extra := map[string]any{}
	if s.cfg.HelperBinary != "" {
		var err error
		bridge, err = startPermissionPrompt(s)
		if err != nil {
			return nil, err
		}
		extra["soviff_permission"] = map[string]any{"command": s.cfg.HelperBinary, "args": []string{"permission-mcp", bridge.address, bridge.token}}
		args = append(args, "--permission-prompt-tool", "mcp__soviff_permission__approve")
		tools += ",mcp__soviff_permission__approve"
	} else if profile.mode == "ask" {
		return nil, errors.New("Claude approval helper is unavailable")
	}
	args = append(args, "--tools", tools)
	config, cleanup, err := writeMCPConfigWithExtra(s.cfg.MCPServers, extra)
	if err != nil {
		_ = bridge.Close()
		return nil, mcpConfigError(err)
	}
	started := false
	defer func() {
		if !started {
			cleanup()
			_ = bridge.Close()
		}
	}()
	if s.cfg.ScratchDir != "" {
		args = append(args, "--add-dir", s.cfg.ScratchDir)
	}
	for _, folder := range s.cfg.outsideFolders() {
		args = append(args, "--add-dir", folder)
	}
	if config != "" {
		args = append(args, "--mcp-config", config)
	}
	if profile.model != "" {
		args = append(args, "--model", profile.model)
	}
	if profile.effort != "" {
		args = append(args, "--effort", profile.effort)
	}
	resumeArgs, err := claudeResumeArgs(s.remoteID)
	if err != nil {
		return nil, err
	}
	args = append(args, resumeArgs...)
	ctx, cancel := context.WithCancel(context.Background())
	cmd := CommandContext(ctx, s.cfg.Binary, args...)
	cmd.Dir = s.cfg.Workspace
	cmd.Env = s.cfg.Env
	setProcessGroup(cmd)
	cmd.Cancel = func() error { return killProcessGroup(cmd.Process) }
	cmd.WaitDelay = 2 * time.Second
	var stderr bytes.Buffer
	cmd.Stderr = &boundedStderr{buf: &stderr, mu: &sync.Mutex{}, max: 16000}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		_ = stdin.Close()
		return nil, err
	}
	if err = startAgentProcess(cmd); err != nil {
		cancel()
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}
	s.pid.Store(int64(cmd.Process.Pid))
	started = true
	p := &claudeProcess{profile: profile, stdin: stdin, cancel: cancel, frames: make(chan claudeFrame, 64), done: make(chan struct{})}
	s.mu.Lock()
	s.liveProc = p
	s.mu.Unlock()
	go s.pump(p)
	go func() {
		defer func() {
			s.mu.Lock()
			unexpected := !p.closing.Load() && !s.closed && s.turnID == "" && s.cfg.OnIdleExit != nil
			s.mu.Unlock()
			close(p.done)
			if unexpected {
				s.cfg.OnIdleExit()
			}
		}()
		defer s.pid.CompareAndSwap(int64(cmd.Process.Pid), 0)
		defer close(p.frames)
		defer cancel()
		defer cleanup()
		defer bridge.Close()
		defer stdin.Close()
		err := readLines(stdout, agentLineLimit, func(raw []byte) {
			rawLine := bytes.TrimSpace(raw)
			if len(rawLine) == 0 || rawLine[0] != '{' {
				return
			}
			var frame claudeFrame
			if err := json.Unmarshal(rawLine, &frame); err != nil {
				return
			}
			if frame.Type == "prompt_suggestion" {
				s.mu.Lock()
				closed := s.closed
				s.mu.Unlock()
				if !closed {
					EmitPromptSuggestion(s.sink, frame.Suggestion)
				}
				return
			}
			select {
			case p.frames <- frame:
			case <-ctx.Done():
			}
		})
		if err != nil {
			p.err = err
			cancel()
		}
		if err := cmd.Wait(); err != nil && p.err == nil {
			p.err = fmt.Errorf("Claude process exited: %w: %s", err, strings.TrimSpace(stderr.String()))
		}
	}()
	return p, nil
}

func (s *claudeSession) SendTurn(ctx context.Context, in TurnInput) error {
	if !s.runMu.TryLock() {
		return errors.New("Claude session is already running a turn")
	}
	defer s.runMu.Unlock()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return errors.New("Claude session is closed")
	}
	if s.run != nil {
		s.mu.Unlock()
		return ErrTurnBusy
	}
	s.turnID = in.TurnID
	s.prompted = make(map[claudePermission]int)
	s.cancel = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		if s.turnID == in.TurnID {
			s.turnID = ""
		}
		s.prompted = nil
		s.cancel = nil
		s.mu.Unlock()
	}()
	if err := ctx.Err(); err != nil {
		return err
	}
	profile := claudeProfile{mode: in.Settings.Mode, model: in.Model, suggestions: s.cfg.suggestsPrompts()}
	if in.Settings.ServiceTier == "fast" || in.Settings.ServiceTier == "default" {
		profile.speed = in.Settings.ServiceTier
	}
	if profile.model == "" {
		profile.model = s.cfg.Model
	}
	if slices.Contains(s.cfg.EffortLevels, in.Settings.Effort) {
		profile.effort = in.Settings.Effort
	} else if len(s.cfg.EffortLevels) > 0 {
		profile.effort = s.cfg.EffortLevels[min(1, len(s.cfg.EffortLevels)-1)]
	}
	if s.proc != nil {
		select {
		case <-s.proc.done:
			s.proc = nil
		default:
		}
	}
	if s.proc != nil && s.proc.profile != profile {
		if s.BackgroundBusy() {
			if !claudeModeCovers(profile.mode, s.proc.profile.mode) {
				return errors.New("A background task is still running with wider access. Stop it, then send the message again to use the new access mode.")
			}
			profile = s.proc.profile
		} else {
			s.proc.close()
			s.proc = nil
		}
	}
	if s.proc == nil {
		var err error
		s.proc, err = s.start(profile)
		if err != nil {
			return err
		}
	}
	p := s.proc
	promptID := uuid.NewString()
	run := newClaudeRun(s, in.TurnID, p, false)
	run.pending[promptID] = true
	run.promptID = promptID
	s.procMu.Lock()
	s.mu.Lock()
	if s.run != nil {
		s.mu.Unlock()
		s.procMu.Unlock()
		return ErrTurnBusy
	}
	s.run = run
	s.steerProcess = p
	s.mu.Unlock()
	held := s.held
	s.held = nil
	if s.holdTimer != nil {
		s.holdTimer.Stop()
		s.holdTimer = nil
	}
	for _, f := range held {
		s.deliver(run, f, true)
	}
	s.procMu.Unlock()
	defer func() { s.mu.Lock(); s.steerProcess = nil; s.mu.Unlock() }()
	frame := map[string]any{"uuid": promptID, "type": "user", "session_id": "default", "parent_tool_use_id": nil, "message": map[string]any{"role": "user", "content": claudeUserContent(in)}}
	if err := p.write(ctx, frame); err != nil {
		s.procMu.Lock()
		s.finishRun(run, err, false)
		s.procMu.Unlock()
		p.close()
		s.proc = nil
		return err
	}
	if s.cfg.OnSessionReady != nil {
		s.cfg.OnSessionReady()
	}
	select {
	case err := <-run.done:
		if run.closeProc {
			p.close()
			s.proc = nil
		}
		select {
		case <-p.done:
			s.proc = nil
		default:
		}
		return err
	case <-ctx.Done():
		s.interruptRun(p, run)
		return ctx.Err()
	}
}

func claudeModeCovers(requested, running string) bool {
	if requested == running {
		return true
	}
	ranks := map[string]int{"plan": 1, "": 2, "default": 2, "ask": 2, "accept-edits": 3, "auto": 4, "full": 5, "full-access": 5}
	want, known := ranks[requested]
	have, knownRunning := ranks[running]
	return known && knownRunning && have <= want
}

type claudeRun struct {
	turn         *claudeTurn
	proc         *claudeProcess
	background   bool
	pending      map[string]bool
	promptID     string
	done         chan error
	finished     bool
	closeProc    bool
	interrupting bool
	lastFrame    time.Time
	watchdog     *time.Timer
}

func newClaudeRun(s *claudeSession, turnID string, p *claudeProcess, background bool) *claudeRun {
	return &claudeRun{turn: newClaudeTurn(s, turnID), proc: p, background: background, pending: map[string]bool{}, done: make(chan error, 1), lastFrame: time.Now()}
}

const (
	claudeHeldLimit         = 4000
	claudeHoldRetry         = 300 * time.Millisecond
	claudeBackgroundIdle    = 60 * time.Second
	claudeBackgroundWatch   = 15 * time.Second
	claudeBackgroundReason  = "Background work finished"
	claudeBackgroundAskNote = "A background agent needs you"
)

func (s *claudeSession) pump(p *claudeProcess) {
	for f := range p.frames {
		s.procMu.Lock()
		s.process(p, f)
		s.procMu.Unlock()
	}
	<-p.done
	s.procMu.Lock()
	defer s.procMu.Unlock()
	s.mu.Lock()
	run := s.run
	if s.liveProc == p {
		s.liveProc = nil
	}
	s.mu.Unlock()
	if run != nil && run.proc == p {
		err := p.err
		if err == nil {
			err = errors.New("Claude process exited before reporting a turn result")
		}
		if run.interrupting {
			err = context.Canceled
		}
		s.finishRun(run, err, false)
	}
	s.held = nil
	if s.holdTimer != nil {
		s.holdTimer.Stop()
		s.holdTimer = nil
	}
	s.stopDetached("interrupted")
}

func claudeOpensTurn(f claudeFrame) bool {
	switch f.Type {
	case "assistant":
		return true
	case "stream_event":
		return f.Event.Type == "message_start"
	case "system":
		return f.Subtype == "api_retry"
	}
	return false
}

func (s *claudeSession) process(p *claudeProcess, f claudeFrame) {
	if isTaskFrame(f) {
		s.handleTask(f)
		return
	}
	if f.ParentToolUseID != "" {
		s.handleAgentFrame(f)
		return
	}
	s.mu.Lock()
	run := s.run
	s.mu.Unlock()
	if run != nil && run.proc == p {
		s.deliver(run, f, false)
		return
	}
	if len(s.held) == 0 && !claudeOpensTurn(f) {
		s.idleFrame(f)
		return
	}
	s.held = append(s.held, f)
	if over := len(s.held) - claudeHeldLimit; over > 0 {
		s.held = append([]claudeFrame(nil), s.held[over:]...)
	}
	s.tryBackgroundRun(p, claudeBackgroundReason)
}

func (s *claudeSession) idleFrame(f claudeFrame) {
	switch f.Type {
	case "rate_limit_event":
		if s.cfg.Limits != nil {
			s.cfg.Limits(f.RateLimitInfo)
		}
	case "result", "system":
		if f.SessionID != "" && f.SessionID != "default" {
			s.remember(f.SessionID)
		}
	}
}

func (s *claudeSession) tryBackgroundRun(p *claudeProcess, reason string) *claudeRun {
	bg, ok := s.sink.(BackgroundTurnSink)
	if !ok {
		return nil
	}
	s.mu.Lock()
	closed := s.closed
	busy := s.run != nil || s.cancel != nil
	s.mu.Unlock()
	if closed || busy {
		return nil
	}
	turnID, err := bg.BeginBackgroundTurn(reason)
	if err != nil {
		if s.holdTimer == nil && len(s.held) > 0 {
			s.holdTimer = time.AfterFunc(claudeHoldRetry, func() {
				s.procMu.Lock()
				defer s.procMu.Unlock()
				s.holdTimer = nil
				s.mu.Lock()
				idle := s.run == nil && s.liveProc == p
				s.mu.Unlock()
				if idle && len(s.held) > 0 {
					s.tryBackgroundRun(p, reason)
				}
			})
		}
		return nil
	}
	run := newClaudeRun(s, turnID, p, true)
	s.mu.Lock()
	s.run = run
	s.turnID = turnID
	s.prompted = make(map[claudePermission]int)
	s.mu.Unlock()
	held := s.held
	s.held = nil
	if s.holdTimer != nil {
		s.holdTimer.Stop()
		s.holdTimer = nil
	}
	s.watchBackground(run)
	for _, f := range held {
		if run.finished {
			s.held = append(s.held, f)
			continue
		}
		s.deliver(run, f, false)
	}
	return run
}

func (s *claudeSession) watchBackground(run *claudeRun) {
	run.watchdog = time.AfterFunc(claudeBackgroundWatch, func() {
		s.procMu.Lock()
		defer s.procMu.Unlock()
		if run.finished {
			return
		}
		s.mu.Lock()
		waiting := len(s.approvals) > 0
		s.mu.Unlock()
		busy := waiting || len(s.detached) > 0
		for _, task := range s.tasks {
			if !task.done {
				busy = true
			}
		}
		if !busy && time.Since(run.lastFrame) > claudeBackgroundIdle {
			s.finishRun(run, nil, false)
			return
		}
		s.watchBackground(run)
	})
}

func (s *claudeSession) deliver(run *claudeRun, f claudeFrame, preamble bool) {
	if run.finished {
		return
	}
	run.lastFrame = time.Now()
	if f.SessionID != "" && f.SessionID != "default" {
		s.remember(f.SessionID)
	}
	if !run.background && !preamble && s.cfg.Turns != nil && f.SessionID != "" && f.SessionID != "default" {
		if run.promptID != "" {
			data, _ := json.Marshal(claudeCursor{Session: f.SessionID, Entry: run.promptID})
			if err := s.cfg.Turns.SaveProviderTurn(run.turn.id, ClaudePromptKey, string(data)); err != nil {
				s.finishRun(run, err, true)
				return
			}
			run.promptID = ""
		}
		if f.Type == "assistant" && f.UUID != "" {
			cursor, _ := json.Marshal(claudeCursor{Session: f.SessionID, Entry: f.UUID})
			if err := s.cfg.Turns.SaveProviderTurn(run.turn.id, ClaudeHistoryKey, string(cursor)); err != nil {
				s.finishRun(run, err, true)
				return
			}
		}
	}
	done, err := run.turn.handle(f)
	if !done {
		return
	}
	if f.Type != "result" {
		s.finishRun(run, err, true)
		return
	}
	if err != nil || run.interrupting || run.background {
		s.finishRun(run, err, false)
		return
	}
	ids := f.UserMessageIDs
	if f.UserMessageUUID != "" {
		ids = append(ids, f.UserMessageUUID)
	}
	if preamble {
		run.turn.answered = false
		return
	}
	if len(ids) == 0 {
		if s.uuidResults {
			run.turn.answered = false
			return
		}
		s.finishRun(run, nil, false)
		return
	}
	s.uuidResults = true
	for _, id := range ids {
		delete(run.pending, id)
	}
	if len(run.pending) > 0 {
		run.turn.answered = false
		return
	}
	s.finishRun(run, nil, false)
}

func (s *claudeSession) finishRun(run *claudeRun, err error, closeProc bool) {
	if run.finished {
		return
	}
	run.finished = true
	run.closeProc = closeProc
	if run.watchdog != nil {
		run.watchdog.Stop()
	}
	run.turn.finishOpenItems()
	if run.turn.worked || err != nil || run.interrupting {
		goalErr := err
		if run.interrupting {
			goalErr = context.Canceled
		}
		s.goal.finish(s.sink, goalErr)
	}
	s.flushAgents()
	s.mu.Lock()
	if s.run == run {
		s.run = nil
		s.lastTurnID = run.turn.id
		if run.background {
			s.turnID = ""
			s.prompted = nil
		}
	}
	for id, ch := range s.approvals {
		delete(s.approvals, id)
		ch <- Decision{Action: "deny"}
	}
	s.mu.Unlock()
	run.done <- err
	if run.background {
		if closeProc && run.proc != nil {
			go run.proc.close()
		}
		if bg, ok := s.sink.(BackgroundTurnSink); ok {
			go bg.EndBackgroundTurn(run.turn.id, err)
		}
	}
}

func (s *claudeSession) interruptRun(p *claudeProcess, run *claudeRun) {
	s.procMu.Lock()
	run.interrupting = true
	s.procMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	request := map[string]any{
		"type": "control_request", "request_id": NewID(),
		"request": map[string]string{"subtype": "interrupt"},
	}
	if err := p.write(ctx, request); err == nil {
		select {
		case <-run.done:
			return
		case <-ctx.Done():
		}
	}
	p.close()
	s.proc = nil
	s.procMu.Lock()
	s.finishRun(run, context.Canceled, false)
	s.procMu.Unlock()
}

func (s *claudeSession) interruptBackground() {
	s.mu.Lock()
	run := s.run
	s.mu.Unlock()
	if run == nil || !run.background || run.proc == nil {
		return
	}
	s.procMu.Lock()
	run.interrupting = true
	s.procMu.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
		defer cancel()
		request := map[string]any{
			"type": "control_request", "request_id": NewID(),
			"request": map[string]string{"subtype": "interrupt"},
		}
		if err := run.proc.write(ctx, request); err == nil {
			select {
			case <-run.done:
				return
			case <-ctx.Done():
			}
		}
		s.procMu.Lock()
		s.finishRun(run, context.Canceled, false)
		s.procMu.Unlock()
	}()
}

func (s *claudeSession) ensureApprovalTurn(reason string) string {
	s.mu.Lock()
	turn := s.turnID
	p := s.liveProc
	s.mu.Unlock()
	if turn != "" || p == nil {
		return turn
	}
	s.procMu.Lock()
	defer s.procMu.Unlock()
	if run := s.tryBackgroundRun(p, reason); run != nil {
		return run.turn.id
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.turnID
}

func (p *claudeProcess) write(ctx context.Context, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	sent := make(chan error, 1)
	go func() {
		p.writeMu.Lock()
		_, wErr := p.stdin.Write(data)
		p.writeMu.Unlock()
		sent <- wErr
	}()
	select {
	case err := <-sent:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *claudeSession) Steer(ctx context.Context, in TurnInput) error {
	s.mu.Lock()
	p, turn := s.steerProcess, s.turnID
	s.mu.Unlock()
	if p == nil || turn != in.TurnID {
		return errors.New("The active turn changed")
	}
	id := uuid.NewString()
	s.procMu.Lock()
	if run := s.run; run != nil && run.proc == p && !run.finished {
		run.pending[id] = true
	}
	s.procMu.Unlock()
	return p.write(ctx, map[string]any{"uuid": id, "type": "user", "priority": "now", "session_id": "default", "parent_tool_use_id": nil, "message": map[string]any{"role": "user", "content": claudeUserContent(in)}})
}

func claudeUserContent(in TurnInput) any {
	var text []Attachment
	var images []any
	for _, a := range in.Attachments {
		if a.Kind == "image" {
			images = append(images, map[string]any{"type": "image", "source": map[string]string{"type": "base64", "media_type": a.MimeType, "data": a.Content}})
		} else {
			text = append(text, a)
		}
	}
	prompt := FormatTurnPrompt(in.Prompt, text)
	if len(images) == 0 {
		return prompt
	}
	return append([]any{map[string]string{"type": "text", "text": prompt}}, images...)
}

func (s *claudeSession) remember(remoteID string) {
	if remoteID != "" && remoteID != s.remoteID {
		s.remoteID = remoteID
		if s.sink != nil {
			s.sink.RemoteID(remoteID)
		}
	}
}

func (s *claudeSession) Interrupt() error {
	s.mu.Lock()
	cancel := s.cancel
	s.mu.Unlock()
	if cancel != nil {
		cancel()
		return nil
	}
	s.interruptBackground()
	return nil
}

func (s *claudeSession) Close() error {
	s.mu.Lock()
	s.closed = true
	if s.cancel != nil {
		s.cancel()
	}
	s.mu.Unlock()
	s.runMu.Lock()
	defer s.runMu.Unlock()
	if s.proc != nil {
		s.proc.close()
		s.proc = nil
	}
	return nil
}

func (s *claudeSession) Compact() error {
	if s.cfg.CompactTurn == nil {
		return errors.New("No thread is available for compaction")
	}
	return s.cfg.CompactTurn()
}

func claudeToolRules(cfg SessionConfig) ([]string, []string) {
	allowed := append([]string(nil), cfg.Permissions.AllowedTools...)
	disallowed := append([]string(nil), cfg.Permissions.DisallowedTools...)
	for _, rule := range cfg.Permissions.UserRules(cfg.ProviderID, cfg.ProjectRoot, cfg.Workspace) {
		disallowed = append(disallowed, claudeDenyRules(rule)...)
	}
	for _, folder := range cfg.Folders {
		for _, rule := range cfg.Permissions.UserRules(cfg.ProviderID, folder.Project, folder.Path) {
			disallowed = append(disallowed, claudeDenyRules(rule.InFolder(folder.Path))...)
		}
	}
	for _, rule := range cfg.Permissions.Rules {
		if rule.Source == model.UserRule {
			continue
		}
		if rule.Provider != "" && rule.Provider != cfg.ProviderID {
			continue
		}
		if rule.Scope == "project" && rule.Project != cfg.ProjectRoot {
			continue
		}
		if rule.Source == "always" && strings.ContainsAny(rule.Pattern, "*?[]()\\,") {
			continue
		}
		tool := rule.Tool
		if rule.Pattern != "" {
			tool += "(" + rule.Pattern + ")"
		}
		switch rule.Action {
		case "allow":
			allowed = append(allowed, tool)
		case "deny":
			disallowed = append(disallowed, tool)
		}
	}
	return uniqueToolRules(allowed), uniqueToolRules(disallowed)
}

func claudeDenyRules(rule model.PermissionRule) []string {
	pattern := strings.TrimSpace(rule.Pattern)
	if rule.Tool == "Bash" {
		return []string{"Bash(" + pattern + ")", "Bash(" + pattern + " *)"}
	}
	pattern = strings.TrimSuffix(strings.TrimPrefix(pattern, "./"), "/")
	if strings.HasPrefix(pattern, "/") {
		pattern = "/" + pattern
	} else if !strings.Contains(pattern, "/") {
		pattern = "**/" + pattern
	}
	return []string{"Edit(" + pattern + ")", "Edit(" + strings.TrimSuffix(pattern, "/**") + "/**)"}
}

func uniqueToolRules(values []string) []string {
	seen := make(map[string]bool, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" && !seen[value] {
			seen[value] = true
			result = append(result, value)
		}
	}
	return result
}

func (s *claudeSession) RespondApproval(requestID string, d Decision) error {
	s.mu.Lock()
	ch, ok := s.approvals[requestID]
	if ok {
		delete(s.approvals, requestID)
	}
	s.mu.Unlock()
	if !ok {
		return errors.New("Approval request is no longer pending")
	}
	if d.Action == "always" {
		d.Action = "allow"
	}
	ch <- d
	return nil
}
