package provider

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const (
	maxSubagentSteps     = 200
	maxSubagentStepTitle = 300
	agentEmitInterval    = 250 * time.Millisecond
	taskOutputTail       = 16000
)

type claudeTask struct {
	id         string
	toolUseID  string
	taskType   string
	background bool
	done       bool
	status     string
	summary    string
	output     string
}

type claudeAgent struct {
	toolUseID  string
	item       model.Item
	payload    model.SubagentPayload
	root       *claudeAgent
	steps      map[string]int
	startedAt  time.Time
	sumTokens  int
	taskTokens bool
	dirty      bool
	closed     bool
}

type claudeDetached struct {
	item      model.Item
	startedAt time.Time
}

func (s *claudeSession) ensureTaskState() {
	if s.tasks == nil {
		s.tasks = map[string]*claudeTask{}
	}
	if s.agents == nil {
		s.agents = map[string]*claudeAgent{}
	}
	if s.detached == nil {
		s.detached = map[string]*claudeDetached{}
	}
}

func (s *claudeSession) openAgent(toolUseID string, it model.Item) {
	s.ensureTaskState()
	var payload model.SubagentPayload
	_ = json.Unmarshal(it.Payload, &payload)
	s.agents[toolUseID] = &claudeAgent{toolUseID: toolUseID, item: it, payload: payload, steps: map[string]int{}, startedAt: time.Now()}
}

func (s *claudeSession) closeAgent(toolUseID string, raw json.RawMessage, result string, durationMS int64, failed bool) json.RawMessage {
	s.ensureTaskState()
	payload := model.SubagentPayload{}
	agent := s.agents[toolUseID]
	if agent != nil {
		payload = agent.payload
		agent.closed = true
		delete(s.agents, toolUseID)
		s.dropNestedAgents(agent)
	} else {
		_ = json.Unmarshal(raw, &payload)
	}
	if result != "" {
		payload.Result = result
	}
	payload.CompletedAt = time.Now().UTC().Format(time.RFC3339)
	if durationMS > 0 {
		payload.DurationMS = durationMS
	}
	payload.NeedsYou = false
	payload.Status = "completed"
	if failed {
		payload.Status = "failed"
	}
	for i := range payload.Steps {
		if payload.Steps[i].Status == "running" {
			if failed {
				payload.Steps[i].Status = "failed"
			} else {
				payload.Steps[i].Status = "completed"
			}
		}
	}
	data, _ := json.Marshal(payload)
	return data
}

func (s *claudeSession) dropNestedAgents(root *claudeAgent) {
	for id, a := range s.agents {
		if a.root == root {
			delete(s.agents, id)
		}
	}
}

func (s *claudeSession) finishedTask(toolUseID string) *claudeTask {
	for _, task := range s.tasks {
		if task.toolUseID == toolUseID && task.done {
			return task
		}
	}
	return nil
}

func (s *claudeSession) runningTask(toolUseID string) *claudeTask {
	for _, task := range s.tasks {
		if task.toolUseID == toolUseID && !task.done {
			return task
		}
	}
	return nil
}

func (s *claudeSession) detach(toolUseID string, call claudeToolCall, resultText string) bool {
	s.ensureTaskState()
	if toolUseID == "" || s.finishedTask(toolUseID) != nil {
		return false
	}
	task := s.runningTask(toolUseID)
	if task == nil {
		return false
	}
	it := call.item
	switch it.Kind {
	case model.ItemCommand:
		var cmd model.CommandPayload
		_ = json.Unmarshal(it.Payload, &cmd)
		if !cmd.Background && !task.background {
			return false
		}
		cmd.Background = true
		cmd.Output = resultText
		cmd.TaskID = task.id
		it.Payload, _ = json.Marshal(cmd)
		s.detached[toolUseID] = &claudeDetached{item: it, startedAt: call.startedAt}
		s.emitUpdated(it)
		return true
	case model.ItemSubagent:
		agent := s.agents[toolUseID]
		if agent == nil || (!agent.payload.Background && !task.background) {
			return false
		}
		agent.payload.Background = true
		agent.payload.Status = "working"
		agent.payload.TaskID = task.id
		agent.item.Payload, _ = json.Marshal(agent.payload)
		s.detached[toolUseID] = &claudeDetached{item: agent.item, startedAt: call.startedAt}
		s.emitUpdated(agent.item)
		return true
	}
	return false
}

func (s *claudeSession) emitUpdated(it model.Item) {
	if s.sink == nil {
		return
	}
	it.Status = model.ItemInProgress
	EmitItemUpdated(s.sink, it)
}

func isTaskFrame(f claudeFrame) bool {
	if f.Type != "system" {
		return false
	}
	switch f.Subtype {
	case "task_started", "task_progress", "task_updated", "task_notification":
		return true
	}
	return false
}

func (s *claudeSession) handleTask(f claudeFrame) {
	s.ensureTaskState()
	if f.TaskID == "" {
		return
	}
	task := s.tasks[f.TaskID]
	if task == nil {
		task = &claudeTask{id: f.TaskID}
		s.tasks[f.TaskID] = task
	}
	if f.ToolUseID != "" {
		task.toolUseID = f.ToolUseID
	}
	if f.TaskType != "" {
		task.taskType = f.TaskType
	}
	if f.IsBackgrounded != nil && *f.IsBackgrounded {
		task.background = true
	}
	switch f.Subtype {
	case "task_started":
		if agent := s.agents[task.toolUseID]; agent != nil {
			agent.payload.TaskID = task.id
			if task.background {
				agent.payload.Background = true
			}
			s.markAgent(agent)
		}
	case "task_progress":
		if agent := s.agents[task.toolUseID]; agent != nil && f.Usage != nil {
			if f.Usage.TotalTokens > 0 {
				agent.taskTokens = true
				agent.payload.TokenCount = f.Usage.TotalTokens
			}
			if f.Usage.ToolUses > 0 {
				agent.payload.ToolUses = f.Usage.ToolUses
			}
			if f.Usage.DurationMS > 0 {
				agent.payload.DurationMS = f.Usage.DurationMS
			}
			if f.LastToolName != "" {
				agent.payload.Label = f.LastToolName
			}
			s.markAgent(agent)
		}
	case "task_updated":
		var patch struct {
			Status         string `json:"status"`
			IsBackgrounded *bool  `json:"is_backgrounded"`
		}
		if json.Unmarshal(f.Patch, &patch) == nil && patch.IsBackgrounded != nil && *patch.IsBackgrounded {
			task.background = true
			if agent := s.agents[task.toolUseID]; agent != nil {
				agent.payload.Background = true
				s.markAgent(agent)
			}
		}
	case "task_notification":
		task.done = true
		task.status = f.Status
		task.summary = f.Summary
		if f.OutputFile != "" && task.taskType != "local_agent" && task.taskType != "remote_agent" {
			task.output = readTaskOutput(f.OutputFile)
		}
		s.finishDetached(task, f)
	}
}

func readTaskOutput(path string) string {
	file, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return ""
	}
	offset := info.Size() - taskOutputTail
	if offset > 0 {
		if _, err := file.Seek(offset, io.SeekStart); err != nil {
			return ""
		}
	}
	data, err := io.ReadAll(io.LimitReader(file, taskOutputTail))
	if err != nil {
		return ""
	}
	text := string(data)
	for len(text) > 0 && !utf8.ValidString(text) {
		text = text[1:]
	}
	if offset > 0 {
		text = "[earlier output omitted]\n" + text
	}
	return text
}

func taskFailed(status string) bool {
	switch strings.ToLower(status) {
	case "failed", "error", "killed", "stopped", "cancelled", "canceled":
		return true
	}
	return false
}

func (s *claudeSession) finishDetached(task *claudeTask, f claudeFrame) {
	if task.toolUseID == "" {
		return
	}
	d := s.detached[task.toolUseID]
	if d == nil {
		return
	}
	delete(s.detached, task.toolUseID)
	it := d.item
	failed := taskFailed(f.Status)
	stopped := strings.EqualFold(f.Status, "killed") || strings.EqualFold(f.Status, "stopped")
	dur := time.Since(d.startedAt).Milliseconds()
	if f.Usage != nil && f.Usage.DurationMS > 0 {
		dur = f.Usage.DurationMS
	}
	switch it.Kind {
	case model.ItemCommand:
		var cmd model.CommandPayload
		_ = json.Unmarshal(it.Payload, &cmd)
		if task.output != "" {
			cmd.Output = task.output
		} else if f.Summary != "" {
			cmd.Output = f.Summary
		}
		cmd.DurationMS = dur
		code := 0
		if failed {
			code = 1
		}
		cmd.ExitCode = &code
		it.Payload, _ = json.Marshal(cmd)
	case model.ItemSubagent:
		it.Payload = s.closeAgent(task.toolUseID, it.Payload, f.Summary, dur, failed)
	}
	if stopped {
		it.EndedAs = "stopped"
	}
	status := model.ItemCompleted
	if failed {
		status = model.ItemFailed
	}
	it.Status = status
	it.CompletedAt = time.Now().UTC()
	if s.sink != nil {
		s.sink.ItemCompleted(it)
	}
}

func subagentStepKind(name string) string {
	switch name {
	case "Bash":
		return "command"
	case "Read":
		return "read"
	case "Edit", "Write", "NotebookEdit", "MultiEdit":
		return "file_change"
	case "Grep", "Glob":
		return "search"
	case "WebSearch", "WebFetch":
		return "web"
	case "Agent", "Task":
		return "subagent"
	case "TodoWrite":
		return "plan"
	}
	if strings.HasPrefix(name, "mcp__") {
		return "mcp_tool"
	}
	return "tool"
}

func clipStep(text string) string {
	text = strings.TrimSpace(text)
	if utf8.RuneCountInString(text) <= maxSubagentStepTitle {
		return text
	}
	return string([]rune(text)[:maxSubagentStepTitle]) + "…"
}

func (s *claudeSession) subagentStepTitle(name string, input map[string]any) (string, string) {
	switch name {
	case "Agent", "Task":
		desc, _ := input["description"].(string)
		if desc == "" {
			desc, _ = input["subagent_type"].(string)
		}
		return desc, ""
	case "TodoWrite":
		return "Tasks", ""
	case "Grep", "Glob":
		pattern, _ := input["pattern"].(string)
		path, _ := input["path"].(string)
		return pattern, path
	case "WebSearch":
		query, _ := input["query"].(string)
		return query, ""
	}
	target := permissionTarget(s.cfg.Workspace, name, input)
	if path := CanonicalWorkspacePath(s.cfg.Workspace, target); path != "" {
		target = path
	}
	if strings.HasPrefix(name, "mcp__") {
		server, tool, _ := strings.Cut(strings.TrimPrefix(name, "mcp__"), "__")
		return server + " · " + tool, ""
	}
	if target == "" {
		return name, ""
	}
	return target, ""
}

func (s *claudeSession) handleAgentFrame(f claudeFrame) {
	s.ensureTaskState()
	agent := s.agents[f.ParentToolUseID]
	if agent == nil {
		return
	}
	root := agent
	if agent.root != nil {
		root = agent.root
	}
	if root.closed {
		return
	}
	if f.Type != "assistant" && f.Type != "user" {
		return
	}
	var msg claudeMessage
	if json.Unmarshal(f.Message, &msg) != nil {
		return
	}
	if f.Type == "assistant" && msg.Usage != nil && !root.taskTokens {
		root.sumTokens += msg.Usage.Input + msg.Usage.Output + msg.Usage.Cached + msg.Usage.Created
		root.payload.TokenCount = root.sumTokens
	}
	var content []claudeBlock
	if json.Unmarshal(msg.Content, &content) != nil {
		var text string
		if f.Type == "assistant" && json.Unmarshal(msg.Content, &text) == nil && strings.TrimSpace(text) != "" {
			s.addStep(root, model.SubagentStep{ID: NewID(), Kind: "message", Title: clipStep(text), Status: "completed"})
		}
		return
	}
	now := time.Now().UTC()
	for _, b := range content {
		switch b.Type {
		case "text":
			if f.Type == "assistant" && strings.TrimSpace(b.Text) != "" {
				s.addStep(root, model.SubagentStep{ID: NewID(), Kind: "message", Title: clipStep(b.Text), Status: "completed", StartedAt: now.Format(time.RFC3339)})
			}
		case "tool_use":
			if f.Type != "assistant" || b.ID == "" {
				continue
			}
			title, detail := s.subagentStepTitle(b.Name, b.Input)
			s.addStep(root, model.SubagentStep{ID: b.ID, Kind: subagentStepKind(b.Name), Title: clipStep(title), Detail: clipStep(detail), Status: "running", StartedAt: now.Format(time.RFC3339)})
			root.payload.Label = b.Name
			if b.Name == "Agent" || b.Name == "Task" {
				s.agents[b.ID] = &claudeAgent{toolUseID: b.ID, root: root, steps: map[string]int{}, startedAt: time.Now()}
			}
		case "tool_result":
			idx, ok := root.steps[b.ToolUseID]
			if !ok {
				continue
			}
			step := &root.payload.Steps[idx]
			step.Status = "completed"
			if b.IsError {
				step.Status = "failed"
			}
			if started, err := time.Parse(time.RFC3339, step.StartedAt); err == nil {
				step.DurationMS = now.Sub(started).Milliseconds()
			}
			if nested := s.agents[b.ToolUseID]; nested != nil && nested.root == root {
				delete(s.agents, b.ToolUseID)
			}
			s.markAgent(root)
		}
	}
}

func (s *claudeSession) addStep(root *claudeAgent, step model.SubagentStep) {
	if step.Title == "" && step.Kind != "plan" {
		step.Title = step.Kind
	}
	if idx, ok := root.steps[step.ID]; ok {
		root.payload.Steps[idx] = step
		s.markAgent(root)
		return
	}
	root.payload.Steps = append(root.payload.Steps, step)
	if over := len(root.payload.Steps) - maxSubagentSteps; over > 0 {
		root.payload.Steps = append([]model.SubagentStep(nil), root.payload.Steps[over:]...)
		root.payload.StepsDropped += over
	}
	root.steps = make(map[string]int, len(root.payload.Steps))
	for i, st := range root.payload.Steps {
		root.steps[st.ID] = i
	}
	s.markAgent(root)
}

func (s *claudeSession) markAgent(agent *claudeAgent) {
	if agent.root != nil {
		agent = agent.root
	}
	if agent.closed {
		return
	}
	agent.payload.LastActivityAt = time.Now().UTC().Format(time.RFC3339)
	agent.payload.DurationMS = max(agent.payload.DurationMS, time.Since(agent.startedAt).Milliseconds())
	agent.dirty = true
	if s.agentTimer == nil {
		s.agentTimer = time.AfterFunc(agentEmitInterval, s.flushAgentsLocked)
	}
}

func (s *claudeSession) flushAgentsLocked() {
	s.procMu.Lock()
	defer s.procMu.Unlock()
	s.flushAgents()
}

func (s *claudeSession) flushAgents() {
	if s.agentTimer != nil {
		s.agentTimer.Stop()
		s.agentTimer = nil
	}
	for _, agent := range s.agents {
		if agent.root != nil || !agent.dirty || agent.closed {
			continue
		}
		agent.dirty = false
		agent.item.Payload, _ = json.Marshal(agent.payload)
		if d := s.detached[agent.toolUseID]; d != nil {
			d.item.Payload = agent.item.Payload
		}
		s.emitUpdated(agent.item)
	}
}

func (s *claudeSession) agentForPermission(tool, target string) *claudeAgent {
	for _, agent := range s.agents {
		if agent.root != nil || agent.closed {
			continue
		}
		for i := len(agent.payload.Steps) - 1; i >= 0; i-- {
			st := agent.payload.Steps[i]
			if st.Status != "running" || st.Kind != subagentStepKind(tool) {
				continue
			}
			if target == "" || st.Title == clipStep(target) || strings.HasSuffix(clipStep(target), st.Title) || strings.HasSuffix(st.Title, clipStep(target)) {
				return agent
			}
		}
	}
	return nil
}

func (s *claudeSession) setAgentNeedsYou(toolUseID string, needs bool) {
	agent := s.agents[toolUseID]
	if agent == nil || agent.closed {
		return
	}
	agent.payload.NeedsYou = needs
	s.markAgent(agent)
	s.flushAgents()
}

func (s *claudeSession) stopDetached(reason string) {
	for id, d := range s.detached {
		it := d.item
		if it.Kind == model.ItemSubagent {
			it.Payload = s.closeAgent(id, it.Payload, "", time.Since(d.startedAt).Milliseconds(), true)
		} else {
			var cmd model.CommandPayload
			if json.Unmarshal(it.Payload, &cmd) == nil {
				cmd.DurationMS = time.Since(d.startedAt).Milliseconds()
				it.Payload, _ = json.Marshal(cmd)
			}
		}
		it.EndedAs = reason
		it.Status = model.ItemFailed
		it.CompletedAt = time.Now().UTC()
		if s.sink != nil {
			s.sink.ItemCompleted(it)
		}
		delete(s.detached, id)
	}
	if s.agentTimer != nil {
		s.agentTimer.Stop()
		s.agentTimer = nil
	}
	s.tasks = map[string]*claudeTask{}
	s.agents = map[string]*claudeAgent{}
}

func (s *claudeSession) BackgroundBusy() bool {
	s.procMu.Lock()
	defer s.procMu.Unlock()
	if len(s.detached) > 0 {
		return true
	}
	for _, task := range s.tasks {
		if !task.done && task.background {
			return true
		}
	}
	return false
}

var ErrTaskUnavailable = errors.New("This background task can no longer be stopped")

func (s *claudeSession) StopTask(taskID string) error {
	if taskID == "" {
		return ErrTaskUnavailable
	}
	s.procMu.Lock()
	task := s.tasks[taskID]
	running := task != nil && !task.done
	s.procMu.Unlock()
	if !running {
		return ErrTaskUnavailable
	}
	s.mu.Lock()
	p := s.liveProc
	s.mu.Unlock()
	if p == nil {
		return ErrTaskUnavailable
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	return p.write(ctx, map[string]any{
		"type": "control_request", "request_id": NewID(),
		"request": map[string]string{"subtype": "stop_task", "task_id": taskID},
	})
}
