package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func loginCommand(provider Provider) (string, []string, error) {
	var args []string
	switch provider.Kind {
	case "codex":
		args = []string{"login"}
	case "claude":
		args = []string{"auth", "login"}
	default:
		return "", nil, errors.New("Select Codex CLI or Claude Code to sign in")
	}
	binary, err := executable(provider.Binary)
	if err != nil {
		return "", nil, err
	}
	binary, err = filepath.Abs(binary)
	return binary, args, err
}

type agentOutput struct {
	pending []byte
	emit    func([]byte)
}

func (o *agentOutput) Write(p []byte) (int, error) {
	o.pending = append(o.pending, p...)
	for {
		i := bytes.IndexByte(o.pending, '\n')
		if i < 0 {
			break
		}
		o.emit(o.pending[:i])
		o.pending = o.pending[i+1:]
	}
	if len(o.pending) > 2*1024*1024 {
		return 0, errors.New("Agent event exceeds 2 MB")
	}
	return len(p), nil
}

type agentStderr struct{ data []byte }

func (o *agentStderr) Write(p []byte) (int, error) {
	o.data = append(o.data, p...)
	if len(o.data) > 16000 {
		o.data = o.data[len(o.data)-16000:]
	}
	return len(p), nil
}

func (h *Harness) cliEvent(s *AgentSession, line []byte) {
	var e struct {
		Type      string          `json:"type"`
		ThreadID  string          `json:"thread_id"`
		SessionID string          `json:"session_id"`
		Result    string          `json:"result"`
		IsError   bool            `json:"is_error"`
		Message   json.RawMessage `json:"message"`
		Item      struct {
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
	if err := json.Unmarshal(line, &e); err != nil {
		if len(bytes.TrimSpace(line)) > 0 {
			h.event(s.ID, "activity", string(line))
		}
		return
	}
	remote := e.ThreadID
	if e.SessionID != "" {
		remote = e.SessionID
	}
	if remote != "" {
		h.mu.Lock()
		s.RemoteID = remote
		h.persist(s)
		h.mu.Unlock()
	}
	switch e.Type {
	case "item.completed":
		switch e.Item.Type {
		case "agent_message":
			h.event(s.ID, "assistant", e.Item.Text)
		case "command_execution":
			h.event(s.ID, "tool", "$ "+e.Item.Command+"\n"+e.Item.Output)
		case "file_change":
			for _, c := range e.Item.Changes {
				switch c.Kind {
				case "update", "add", "delete":
					path := canonicalEventPath(sessionWorkspace(s), c.Path)
					if path != "" {
						h.eventWithPath(s.ID, "tool", c.Kind+" "+path, path)
					} else {
						h.event(s.ID, "tool", c.Kind)
					}
				default:
					h.event(s.ID, "tool", c.Kind+" "+c.Path)
				}
			}
		}
	case "assistant":
		var message struct {
			Content []struct {
				Type  string          `json:"type"`
				Text  string          `json:"text"`
				Name  string          `json:"name"`
				Input json.RawMessage `json:"input"`
			} `json:"content"`
		}
		if json.Unmarshal(e.Message, &message) == nil {
			for _, c := range message.Content {
				if c.Type == "text" {
					h.event(s.ID, "assistant", c.Text)
				}
				if c.Type == "tool_use" {
					if c.Name == "Edit" || c.Name == "Write" {
						var input struct {
							FilePath string `json:"file_path"`
							Path     string `json:"path"`
						}
						json.Unmarshal(c.Input, &input)
						if input.FilePath == "" {
							input.FilePath = input.Path
						}
						h.eventWithPath(s.ID, "tool", c.Name, input.FilePath)
					} else {
						h.event(s.ID, "tool", c.Name+"\n"+string(c.Input))
					}
				}
			}
		}
	case "result":
		if e.IsError {
			h.event(s.ID, "error", e.Result)
		} else if e.Result != "" {
			h.mu.Lock()
			answered := false
			for i := len(s.Events) - 1; i >= 0 && s.Events[i].Role != "user"; i-- {
				if s.Events[i].Role == "assistant" {
					answered = true
					break
				}
			}
			h.mu.Unlock()
			if !answered {
				h.event(s.ID, "assistant", e.Result)
			}
		}
	case "error", "turn.failed":
		h.event(s.ID, "error", string(line))
	}
}

func (h *Harness) runCLI(ctx context.Context, s *AgentSession, p Provider, prompt string) error {
	binary, err := executable(p.Binary)
	if err != nil {
		return err
	}
	args := []string{}
	if p.Kind == "codex" {
		args = []string{"exec"}
		if s.RemoteID != "" {
			args = append(args, "resume")
		}
		args = append(args, "--json", "-c", `sandbox_mode="workspace-write"`, "-c", `approval_policy="never"`)
		if p.Model != "" {
			args = append(args, "--model", p.Model)
		}
		if s.RemoteID != "" {
			args = append(args, s.RemoteID)
		}
		args = append(args, "-")
	} else {
		args = []string{"--print", "--verbose", "--output-format", "stream-json", "--permission-mode", "acceptEdits", "--tools", "Read,Edit,Write,Glob,Grep"}
		if p.Model != "" {
			args = append(args, "--model", p.Model)
		}
		if s.RemoteID != "" {
			args = append(args, "--resume", s.RemoteID)
		}
	}
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir = sessionWorkspace(s)
	cmd.Stdin = strings.NewReader(prompt)
	cmd.Env = cliEnvironment()
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return os.ErrProcessDone
		}
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
	cmd.WaitDelay = 3 * time.Second
	failed := false
	output := &agentOutput{emit: func(line []byte) {
		var status struct {
			Type    string `json:"type"`
			IsError bool   `json:"is_error"`
		}
		json.Unmarshal(line, &status)
		if status.IsError || status.Type == "error" || status.Type == "turn.failed" {
			failed = true
		}
		h.cliEvent(s, line)
	}}
	stderr := &agentStderr{}
	cmd.Stdout = output
	cmd.Stderr = stderr
	h.event(s.ID, "activity", "Starting "+p.Name)
	err = cmd.Run()
	if len(output.pending) > 0 {
		output.emit(output.pending)
	}
	if ctx.Err() != nil {
		return errors.New("Agent stopped")
	}
	if err != nil {
		return fmt.Errorf("%s: %w\n%s", p.Name, err, strings.TrimSpace(string(stderr.data)))
	}
	if failed {
		return errors.New(p.Name + " reported a failed turn; see the events above")
	}
	return nil
}
