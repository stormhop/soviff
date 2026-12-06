package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"io"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type ClaudeAdapter struct{}

func NewClaudeAdapter() *ClaudeAdapter { return &ClaudeAdapter{} }

func (*ClaudeAdapter) ID() string { return "claude" }

func (*ClaudeAdapter) Capabilities(string) Capabilities {
	return Capabilities{Modes: []string{"ask", "accept-edits", "full-access", "own"}, Approvals: true, Interrupt: true, Resume: true, StreamText: true, Usage: true, ContextWindow: true, Cost: true, Plan: true, Compact: true, Images: true}
}

func (*ClaudeAdapter) Open(_ context.Context, cfg SessionConfig, sink Sink) (Session, error) {
	return &claudeSession{cfg: cfg, sink: sink, remoteID: cfg.RemoteID}, nil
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
	retries      retryNotice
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

type claudeProfile struct{ mode, model, effort, speed string }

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

func claudeSupportsPromptSuggestions(bin string) bool {
	if bin == "" {
		return false
	}
	if cached, ok := claudePromptSuggestionsSupport.Load(bin); ok {
		return cached.(bool)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, _ := exec.CommandContext(ctx, bin, "--help").CombinedOutput()
	supported := strings.Contains(string(out), "--prompt-suggestions")
	claudePromptSuggestionsSupport.Store(bin, supported)
	return supported
}

func (s *claudeSession) start(profile claudeProfile) (*claudeProcess, error) {
	tools := "Read,Edit,Write,NotebookEdit,Glob,Grep,TodoWrite,Bash,WebSearch,WebFetch,AskUserQuestion,EnterPlanMode,ExitPlanMode,Skill,Agent,Task"
	args := append(append([]string{}, s.cfg.Args...), "--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages")
	if claudeSupportsPromptSuggestions(s.cfg.Binary) && !slices.Contains(args, "--prompt-suggestions") {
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
		extra["hunklo_permission"] = map[string]any{"command": s.cfg.HelperBinary, "args": []string{"permission-mcp", bridge.address, bridge.token}}
		args = append(args, "--permission-prompt-tool", "mcp__hunklo_permission__approve")
		tools += ",mcp__hunklo_permission__approve"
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
	cmd := exec.CommandContext(ctx, s.cfg.Binary, args...)
	cmd.Dir = s.cfg.Workspace
	cmd.Env = s.cfg.Env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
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
	if err = cmd.Start(); err != nil {
		cancel()
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}
	s.pid.Store(int64(cmd.Process.Pid))
	started = true
	p := &claudeProcess{profile: profile, stdin: stdin, cancel: cancel, frames: make(chan claudeFrame, 8), done: make(chan struct{})}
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
		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 64*1024), 8<<20)
	readLoop:
		for scanner.Scan() {
			rawLine := bytes.TrimSpace(scanner.Bytes())
			if len(rawLine) == 0 || rawLine[0] != '{' {
				continue
			}
			var frame claudeFrame
			if err := json.Unmarshal(rawLine, &frame); err != nil {
				continue
			}
			if frame.Type == "prompt_suggestion" {
				s.mu.Lock()
				closed := s.closed
				s.mu.Unlock()
				if !closed {
					EmitPromptSuggestion(s.sink, frame.Suggestion)
				}
				continue
			}
			select {
			case p.frames <- frame:
			case <-ctx.Done():
				break readLoop
			}
		}
		if err := scanner.Err(); err != nil {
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
	s.turnID = in.TurnID
	s.prompted = make(map[claudePermission]int)
	s.cancel = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.turnID = ""
		s.prompted = nil
		s.cancel = nil
		for id, ch := range s.approvals {
			delete(s.approvals, id)
			ch <- Decision{Action: "deny"}
		}
		s.mu.Unlock()
	}()
	if err := ctx.Err(); err != nil {
		return err
	}
	profile := claudeProfile{mode: in.Settings.Mode, model: in.Model}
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
		s.proc.close()
		s.proc = nil
	}
	if s.proc == nil {
		var err error
		s.proc, err = s.start(profile)
		if err != nil {
			return err
		}
	}
	p := s.proc
	content := claudeUserContent(in)
	promptID := uuid.NewString()
	frame := map[string]any{"uuid": promptID, "type": "user", "session_id": "default", "parent_tool_use_id": nil, "message": map[string]any{"role": "user", "content": content}}
	if err := p.write(ctx, frame); err != nil {
		p.close()
		s.proc = nil
		return err
	}
	if s.cfg.OnSessionReady != nil {
		s.cfg.OnSessionReady()
	}
	s.mu.Lock()
	s.steerProcess = p
	s.mu.Unlock()
	defer func() { s.mu.Lock(); s.steerProcess = nil; s.mu.Unlock() }()
	turn := newClaudeTurn(s, in.TurnID)
	defer turn.finishOpenItems()
	for {
		select {
		case <-ctx.Done():
			s.interruptProcess(p)
			return ctx.Err()
		case f, ok := <-p.frames:
			if !ok {
				<-p.done
				s.proc = nil
				if p.err != nil {
					return p.err
				}
				return errors.New("Claude process exited before reporting a turn result")
			}
			if f.ParentToolUseID != "" {
				turn.handleSubagentFrame(f)
				continue
			}
			s.remember(f.SessionID)
			if promptID != "" && f.SessionID != "" && s.cfg.Turns != nil {
				data, _ := json.Marshal(claudeCursor{Session: f.SessionID, Entry: promptID})
				if err := s.cfg.Turns.SaveProviderTurn(in.TurnID, ClaudePromptKey, string(data)); err != nil {
					p.close()
					s.proc = nil
					return err
				}
				promptID = ""
			}
			if f.Type == "assistant" && f.UUID != "" && f.SessionID != "" && s.cfg.Turns != nil {
				cursor, _ := json.Marshal(claudeCursor{Session: f.SessionID, Entry: f.UUID})
				if err := s.cfg.Turns.SaveProviderTurn(in.TurnID, ClaudeHistoryKey, string(cursor)); err != nil {
					p.close()
					s.proc = nil
					return err
				}
			}
			done, err := turn.handle(f)
			if done {
				if f.Type != "result" {
					p.close()
					s.proc = nil
				}
				return err
			}
		}
	}
}

func (s *claudeSession) interruptProcess(p *claudeProcess) {
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	request := map[string]any{
		"type": "control_request", "request_id": NewID(),
		"request": map[string]string{"subtype": "interrupt"},
	}
	if err := p.write(ctx, request); err == nil {
		for {
			select {
			case frame, open := <-p.frames:
				if !open {
					s.proc = nil
					return
				}
				if frame.Type == "result" && frame.ParentToolUseID == "" {
					s.remember(frame.SessionID)
					return
				}
			case <-ctx.Done():
				p.close()
				s.proc = nil
				return
			}
		}
	}
	p.close()
	s.proc = nil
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
	return p.write(ctx, map[string]any{"type": "user", "session_id": "default", "parent_tool_use_id": nil, "message": map[string]any{"role": "user", "content": claudeUserContent(in)}})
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
	defer s.mu.Unlock()
	if s.cancel != nil {
		s.cancel()
	}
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
	for _, rule := range cfg.Permissions.Rules {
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
