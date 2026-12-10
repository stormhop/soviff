package provider

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type codexChild struct {
	threadID string
	item     model.Item
	payload  model.SubagentPayload
	steps    map[string]int
	dirty    bool
	timer    *time.Timer
	lastEmit time.Time
}

func codexParamsThread(raw json.RawMessage) string {
	var p struct {
		ThreadID string `json:"threadId"`
	}
	_ = json.Unmarshal(raw, &p)
	return p.ThreadID
}

func (s *codexAppSession) isChildThread(threadID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return threadID != "" && s.remoteThreadID != "" && threadID != s.remoteThreadID
}

func (s *codexAppSession) childFor(threadID string) *codexChild {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.children[threadID]
}

func codexAgentStatus(status string) (string, bool) {
	switch status {
	case "completed", "shutdown":
		return "completed", true
	case "errored", "notFound":
		return "failed", true
	case "interrupted":
		return "stopped", true
	}
	return "working", false
}

func (s *codexAppSession) collabItem(turnID, localID string, itemStatus model.ItemStatus, raw json.RawMessage) (model.Item, bool) {
	var call struct {
		Tool              string                                      `json:"tool"`
		Prompt            string                                      `json:"prompt"`
		ReceiverThreadIDs []string                                    `json:"receiverThreadIds"`
		AgentsStates      map[string]struct{ Status, Message string } `json:"agentsStates"`
	}
	_ = json.Unmarshal(raw, &call)
	if call.Tool == "spawnAgent" {
		child, replay := s.ensureChild(turnID, localID, call.Prompt, call.ReceiverThreadIDs)
		for _, env := range replay {
			s.handleChildNotification(codexParamsThread(env.Params), env)
		}
		for id, st := range call.AgentsStates {
			s.applyChildState(id, st.Status, st.Message)
		}
		s.mu.Lock()
		payload := child.payload
		s.mu.Unlock()
		if itemStatus == model.ItemFailed && len(call.ReceiverThreadIDs) == 0 {
			payload.Status = "failed"
			payload.Result = "Agent spawn failed"
			data, _ := json.Marshal(payload)
			return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemSubagent, Status: model.ItemFailed, Payload: data}, true
		}
		status := model.ItemInProgress
		switch payload.Status {
		case "completed":
			status = model.ItemCompleted
		case "failed", "stopped":
			status = model.ItemFailed
		}
		data, _ := json.Marshal(payload)
		return model.Item{ID: localID, TurnID: turnID, Kind: model.ItemSubagent, Status: status, Payload: data}, true
	}
	for id, st := range call.AgentsStates {
		s.applyChildState(id, st.Status, st.Message)
	}
	return model.Item{}, false
}

func codexAgentName(path string) string {
	path = strings.TrimRight(path, "/")
	if at := strings.LastIndex(path, "/"); at >= 0 {
		path = path[at+1:]
	}
	return strings.TrimSpace(strings.NewReplacer("_", " ", "-", " ").Replace(path))
}

func (s *codexAppSession) subAgentActivityItem(turnID, localID string, raw json.RawMessage) (model.Item, bool) {
	var act struct {
		Kind          string `json:"kind"`
		AgentThreadID string `json:"agentThreadId"`
		AgentPath     string `json:"agentPath"`
	}
	if json.Unmarshal(raw, &act) != nil || act.AgentThreadID == "" {
		return model.Item{}, false
	}
	switch act.Kind {
	case "started":
		if existing := s.childFor(act.AgentThreadID); existing != nil && existing.item.ID != localID {
			return model.Item{}, false
		}
		child, replay := s.ensureChild(turnID, localID, "", []string{act.AgentThreadID})
		s.mu.Lock()
		child.payload.Tool = "subAgentActivity"
		if name := codexAgentName(act.AgentPath); name != "" {
			child.payload.Name = clipStep(name)
		}
		s.mu.Unlock()
		for _, env := range replay {
			s.handleChildNotification(codexParamsThread(env.Params), env)
		}
		s.mu.Lock()
		payload := child.payload
		item := child.item
		s.mu.Unlock()
		item.Payload, _ = json.Marshal(payload)
		item.Status = model.ItemInProgress
		return item, true
	case "completed":
		s.applyChildState(act.AgentThreadID, "completed", "")
	case "interrupted":
		s.applyChildState(act.AgentThreadID, "interrupted", "")
	case "interacted":
		s.applyChildState(act.AgentThreadID, "running", "")
	}
	return model.Item{}, false
}

func (s *codexAppSession) ensureChild(turnID, localID, prompt string, threads []string) (*codexChild, []rpcEnvelope) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.children == nil {
		s.children = map[string]*codexChild{}
	}
	var child *codexChild
	for _, c := range s.children {
		if c.item.ID == localID {
			child = c
			break
		}
	}
	if child == nil {
		name := strings.TrimSpace(firstLine(prompt))
		if name == "" {
			name = "Subagent"
		}
		child = &codexChild{
			item:  model.Item{ID: localID, TurnID: turnID, Kind: model.ItemSubagent, Status: model.ItemInProgress},
			steps: map[string]int{},
			payload: model.SubagentPayload{
				ID:        localID,
				Tool:      "spawnAgent",
				Name:      clipStep(name),
				GroupID:   turnID,
				Prompt:    TruncateText(prompt),
				Status:    "working",
				StartedAt: time.Now().UTC().Format(time.RFC3339),
			},
		}
	}
	for _, id := range threads {
		if id != "" {
			child.threadID = id
			s.children[id] = child
		}
	}
	if child.threadID == "" {
		s.children["pending:"+localID] = child
	} else {
		delete(s.children, "pending:"+localID)
	}
	var replay []rpcEnvelope
	for _, id := range threads {
		replay = append(replay, s.orphans[id]...)
		delete(s.orphans, id)
	}
	return child, replay
}

func firstLine(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	return line
}

func (s *codexAppSession) applyChildState(threadID, status, message string) {
	child := s.childFor(threadID)
	if child == nil {
		return
	}
	mapped, terminal := codexAgentStatus(status)
	s.mu.Lock()
	child.payload.Status = mapped
	if message != "" {
		child.payload.Result = TruncateText(message)
	}
	if terminal {
		child.payload.CompletedAt = time.Now().UTC().Format(time.RFC3339)
		if started, err := time.Parse(time.RFC3339, child.payload.StartedAt); err == nil {
			child.payload.DurationMS = time.Since(started).Milliseconds()
		}
	}
	s.mu.Unlock()
	if terminal {
		s.emitChild(child, true)
		return
	}
	s.markChild(child)
}

func codexStepFromItem(it model.Item) (model.SubagentStep, bool) {
	step := model.SubagentStep{ID: it.ID, Kind: string(it.Kind), Status: "running", StartedAt: it.CreatedAt.Format(time.RFC3339)}
	switch it.Status {
	case model.ItemCompleted:
		step.Status = "completed"
	case model.ItemFailed, model.ItemDeclined:
		step.Status = "failed"
	}
	switch it.Kind {
	case model.ItemAssistantMessage:
		var p model.MessagePayload
		_ = json.Unmarshal(it.Payload, &p)
		if strings.TrimSpace(p.Text) == "" {
			return step, false
		}
		step.Kind = "message"
		step.Title = clipStep(p.Text)
	case model.ItemCommand:
		var p model.CommandPayload
		_ = json.Unmarshal(it.Payload, &p)
		step.Title = clipStep(p.Command)
		step.DurationMS = p.DurationMS
	case model.ItemFileChange:
		var p model.FileChangePayload
		_ = json.Unmarshal(it.Payload, &p)
		var paths []string
		for _, c := range p.Changes {
			paths = append(paths, c.Path)
		}
		step.Title = clipStep(strings.Join(paths, ", "))
	case model.ItemRead:
		var p model.ReadPayload
		_ = json.Unmarshal(it.Payload, &p)
		step.Title = clipStep(p.Path)
	case model.ItemSearch:
		var p model.SearchPayload
		_ = json.Unmarshal(it.Payload, &p)
		step.Title = clipStep(p.Query)
		step.Detail = clipStep(p.Path)
	case model.ItemWeb:
		var p model.WebPayload
		_ = json.Unmarshal(it.Payload, &p)
		step.Title = clipStep(p.Query + p.URL)
	case model.ItemMCPTool:
		var p model.MCPToolPayload
		_ = json.Unmarshal(it.Payload, &p)
		step.Title = clipStep(p.Server + " · " + p.Tool)
	case model.ItemSubagent:
		var p model.SubagentPayload
		_ = json.Unmarshal(it.Payload, &p)
		step.Title = clipStep(p.Name)
	default:
		return step, false
	}
	if step.Title == "" {
		step.Title = step.Kind
	}
	return step, true
}

func (s *codexAppSession) handleChildNotification(threadID string, env rpcEnvelope) {
	child := s.childFor(threadID)
	if child == nil {
		s.mu.Lock()
		if s.orphans == nil {
			s.orphans = map[string][]rpcEnvelope{}
		}
		if len(s.orphans[threadID]) < 500 {
			s.orphans[threadID] = append(s.orphans[threadID], env)
		}
		s.mu.Unlock()
		return
	}
	switch env.Method {
	case "item/started", "item/completed":
		var p struct {
			Item json.RawMessage `json:"item"`
		}
		if json.Unmarshal(env.Params, &p) != nil {
			return
		}
		status := model.ItemInProgress
		if env.Method == "item/completed" {
			status = model.ItemCompleted
		}
		var base struct {
			ID   string `json:"id"`
			Type string `json:"type"`
		}
		if json.Unmarshal(p.Item, &base) != nil || base.Type == "reasoning" || base.Type == "collabAgentToolCall" || base.Type == "subAgentActivity" {
			return
		}
		if base.Type == "userMessage" {
			s.childPrompt(child, p.Item)
			return
		}
		it, ok := s.mapChildItem(p.Item, status)
		if !ok {
			return
		}
		step, ok := codexStepFromItem(it)
		if !ok {
			return
		}
		step.ID = base.ID
		s.mu.Lock()
		if idx, exists := child.steps[step.ID]; exists {
			if step.StartedAt == "" || strings.HasPrefix(step.StartedAt, "0001") {
				step.StartedAt = child.payload.Steps[idx].StartedAt
			}
			child.payload.Steps[idx] = step
		} else {
			child.payload.Steps = append(child.payload.Steps, step)
			if over := len(child.payload.Steps) - maxSubagentSteps; over > 0 {
				child.payload.Steps = append([]model.SubagentStep(nil), child.payload.Steps[over:]...)
				child.payload.StepsDropped += over
			}
			child.steps = make(map[string]int, len(child.payload.Steps))
			for i, st := range child.payload.Steps {
				child.steps[st.ID] = i
			}
		}
		if step.Kind != "message" {
			child.payload.Label = step.Kind
		} else if status == model.ItemCompleted {
			var msg model.MessagePayload
			if json.Unmarshal(it.Payload, &msg) == nil && strings.TrimSpace(msg.Text) != "" {
				child.payload.Result = TruncateText(msg.Text)
			}
		}
		s.mu.Unlock()
		s.markChild(child)
	case "thread/tokenUsage/updated":
		var p struct {
			TokenUsage struct {
				Total struct {
					TotalTokens int `json:"totalTokens"`
				} `json:"total"`
			} `json:"tokenUsage"`
		}
		if json.Unmarshal(env.Params, &p) == nil && p.TokenUsage.Total.TotalTokens > 0 {
			s.mu.Lock()
			child.payload.TokenCount = p.TokenUsage.Total.TotalTokens
			s.mu.Unlock()
			s.markChild(child)
		}
	}
}

func (s *codexAppSession) childPrompt(child *codexChild, raw json.RawMessage) {
	var msg struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if json.Unmarshal(raw, &msg) != nil {
		return
	}
	var parts []string
	for _, c := range msg.Content {
		if c.Type == "text" && strings.TrimSpace(c.Text) != "" {
			parts = append(parts, c.Text)
		}
	}
	prompt := strings.TrimSpace(strings.Join(parts, "\n"))
	s.mu.Lock()
	if prompt == "" || child.payload.Prompt != "" {
		s.mu.Unlock()
		return
	}
	child.payload.Prompt = TruncateText(prompt)
	s.mu.Unlock()
	s.markChild(child)
}

func (s *codexAppSession) mapChildItem(raw json.RawMessage, status model.ItemStatus) (model.Item, bool) {
	it, ok := s.mapCodexItemWith("", raw, status, func(id string) string { return "child:" + id })
	if ok && it.CreatedAt.IsZero() {
		it.CreatedAt = time.Now().UTC()
	}
	return it, ok
}

func (s *codexAppSession) markChild(child *codexChild) {
	s.mu.Lock()
	child.dirty = true
	if child.timer != nil {
		s.mu.Unlock()
		return
	}
	wait := agentEmitInterval - time.Since(child.lastEmit)
	if wait < 0 {
		wait = 0
	}
	child.timer = time.AfterFunc(wait, func() { s.emitChild(child, false) })
	s.mu.Unlock()
}

func (s *codexAppSession) emitChild(child *codexChild, final bool) {
	s.mu.Lock()
	if child.timer != nil {
		child.timer.Stop()
		child.timer = nil
	}
	if !child.dirty && !final {
		s.mu.Unlock()
		return
	}
	child.dirty = false
	child.lastEmit = time.Now()
	payload := child.payload
	if final {
		for i := range payload.Steps {
			if payload.Steps[i].Status == "running" {
				payload.Steps[i].Status = "completed"
			}
		}
		child.payload = payload
	}
	data, _ := json.Marshal(payload)
	it := child.item
	it.Payload = data
	it.Status = model.ItemInProgress
	s.mu.Unlock()
	if s.sink == nil {
		return
	}
	if !final {
		EmitItemUpdated(s.sink, it)
		return
	}
	it.CompletedAt = time.Now().UTC()
	it.Status = model.ItemCompleted
	if payload.Status == "failed" || payload.Status == "stopped" {
		it.Status = model.ItemFailed
	}
	s.sink.ItemCompleted(it)
}

func (s *codexAppSession) requestApproval(params json.RawMessage, a model.Approval) {
	if s.sink == nil {
		return
	}
	if thread := codexParamsThread(params); s.isChildThread(thread) {
		if child := s.childFor(thread); child != nil {
			s.mu.Lock()
			a.Agent = child.payload.Name
			a.AgentItemID = child.item.ID
			child.payload.NeedsYou = true
			s.mu.Unlock()
			s.markChild(child)
		}
	}
	s.sink.ApprovalRequested(a)
}

func (s *codexAppSession) clearChildNeedsYou() {
	s.mu.Lock()
	var dirty []*codexChild
	for _, child := range s.children {
		if child.payload.NeedsYou {
			child.payload.NeedsYou = false
			dirty = append(dirty, child)
		}
	}
	s.mu.Unlock()
	for _, child := range dirty {
		s.markChild(child)
	}
}
