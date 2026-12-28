package provider

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const maxOrphanBytes = 4 * 1024 * 1024

type codexChild struct {
	threadID string
	turnID   string
	closed   bool
	endedAs  string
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

func (s *codexAppSession) childOwner(threadID string) (*codexChild, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if child := s.children[threadID]; child != nil {
		return child, false
	}
	child := s.nested[threadID]
	return child, child != nil
}

func (s *codexAppSession) takeOrphans(threadID string) []rpcEnvelope {
	queued := s.orphans[threadID]
	for _, env := range queued {
		s.orphanBytes -= len(env.Params)
	}
	delete(s.orphans, threadID)
	return queued
}

func (c *codexChild) putStep(step model.SubagentStep) {
	if idx, exists := c.steps[step.ID]; exists {
		if step.StartedAt == "" || strings.HasPrefix(step.StartedAt, "0001") {
			step.StartedAt = c.payload.Steps[idx].StartedAt
		}
		if step.Title == "" {
			step.Title = c.payload.Steps[idx].Title
		}
		c.payload.Steps[idx] = step
		return
	}
	c.payload.Steps = append(c.payload.Steps, step)
	if over := len(c.payload.Steps) - maxSubagentSteps; over > 0 {
		c.payload.Steps = append([]model.SubagentStep(nil), c.payload.Steps[over:]...)
		c.payload.StepsDropped += over
	}
	c.steps = make(map[string]int, len(c.payload.Steps))
	for i, st := range c.payload.Steps {
		c.steps[st.ID] = i
	}
}

func (s *codexAppSession) handleNestedAgent(child *codexChild, raw json.RawMessage) {
	var call struct {
		Type              string                                      `json:"type"`
		Kind              string                                      `json:"kind"`
		AgentThreadID     string                                      `json:"agentThreadId"`
		AgentPath         string                                      `json:"agentPath"`
		Model             string                                      `json:"model"`
		Tool              string                                      `json:"tool"`
		Prompt            string                                      `json:"prompt"`
		ReceiverThreadIDs []string                                    `json:"receiverThreadIds"`
		AgentsStates      map[string]struct{ Status, Message string } `json:"agentsStates"`
	}
	if json.Unmarshal(raw, &call) != nil {
		return
	}
	title := ""
	var opened []string
	states := map[string]string{}
	if call.Type == "subAgentActivity" {
		title = codexAgentName(call.AgentPath)
		if call.Kind == "started" {
			opened = []string{call.AgentThreadID}
		} else if call.Kind == "completed" || call.Kind == "interrupted" {
			states[call.AgentThreadID] = call.Kind
		}
	} else {
		if call.Tool == "spawnAgent" {
			title = strings.TrimSpace(firstLine(call.Prompt))
			opened = call.ReceiverThreadIDs
		}
		for id, state := range call.AgentsStates {
			states[id] = state.Status
		}
	}
	for _, id := range opened {
		s.setAgentModel(id, call.Model)
	}
	title = clipStep(title)
	if title == "" {
		title = "Subagent"
	}
	var replay []rpcEnvelope
	changed := false
	s.mu.Lock()
	for _, id := range opened {
		if id == "" || id == s.remoteThreadID || s.children[id] != nil || s.nested[id] != nil {
			continue
		}
		if s.nested == nil {
			s.nested = map[string]*codexChild{}
		}
		s.nested[id] = child
		replay = append(replay, s.takeOrphans(id)...)
		if child.payload.Status == "working" {
			child.putStep(model.SubagentStep{ID: "agent:" + id, Kind: "subagent", Title: title, Status: "running", StartedAt: time.Now().UTC().Format(time.RFC3339)})
			changed = true
		}
	}
	for id, state := range states {
		mapped, terminal := codexAgentStatus(state)
		if terminal && s.nested[id] == child && child.finishNested(id, mapped) {
			changed = true
		}
	}
	s.mu.Unlock()
	if changed {
		s.markChild(child)
	}
	for _, env := range replay {
		s.handleChildNotification(codexParamsThread(env.Params), env)
	}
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
		Model             string                                      `json:"model"`
		Prompt            string                                      `json:"prompt"`
		ReceiverThreadIDs []string                                    `json:"receiverThreadIds"`
		AgentsStates      map[string]struct{ Status, Message string } `json:"agentsStates"`
	}
	_ = json.Unmarshal(raw, &call)
	if call.Tool == "spawnAgent" {
		for _, id := range call.ReceiverThreadIDs {
			s.setAgentModel(id, call.Model)
		}
		child, replay := s.ensureChild(turnID, localID, call.Prompt, call.ReceiverThreadIDs)
		for _, env := range replay {
			s.handleChildNotification(codexParamsThread(env.Params), env)
		}
		for id, st := range call.AgentsStates {
			s.applyChildState(id, st.Status, st.Message)
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if itemStatus == model.ItemFailed && len(call.ReceiverThreadIDs) == 0 {
			child.payload.Result = "Agent spawn failed"
			child.finish("failed")
			delete(s.children, "pending:"+localID)
		}
		return child.snapshot(), true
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
		Model         string `json:"model"`
	}
	if json.Unmarshal(raw, &act) != nil || act.AgentThreadID == "" {
		return model.Item{}, false
	}
	switch act.Kind {
	case "started":
		s.setAgentModel(act.AgentThreadID, act.Model)
		if existing := s.childFor(act.AgentThreadID); existing != nil && existing.item.ID != localID {
			return model.Item{}, false
		}
		child, replay := s.ensureChild(turnID, localID, "", []string{act.AgentThreadID})
		s.mu.Lock()
		child.payload.Tool = "subAgentActivity"
		child.payload.TaskID = act.AgentThreadID
		if name := codexAgentName(act.AgentPath); name != "" {
			child.payload.Name = clipStep(name)
		}
		s.mu.Unlock()
		for _, env := range replay {
			s.handleChildNotification(codexParamsThread(env.Params), env)
		}
		s.mu.Lock()
		item := child.snapshot()
		s.mu.Unlock()
		return item, true
	case "completed":
		s.applyChildState(act.AgentThreadID, "completed", "")
	case "interrupted":
		s.applyChildState(act.AgentThreadID, "interrupted", "")
	case "interacted":
		if child := s.childFor(act.AgentThreadID); child != nil {
			s.reopenChild(child)
		}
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
			child.payload.TaskID = id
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
		replay = append(replay, s.takeOrphans(id)...)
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
	changed := message != "" && child.payload.Result != TruncateText(message)
	if changed {
		child.payload.Result = TruncateText(message)
	}
	s.mu.Unlock()
	if terminal {
		endedAs := ""
		if mapped == "stopped" {
			endedAs = "interrupted"
		}
		s.finishChild(child, mapped, endedAs)
	}
	if changed || !terminal {
		s.markChild(child)
	}
}

func (s *codexAppSession) noteChildActivity(child *codexChild, nested bool, env rpcEnvelope) {
	var p struct {
		TurnID string `json:"turnId"`
	}
	_ = json.Unmarshal(env.Params, &p)
	s.mu.Lock()
	if child.closed {
		s.mu.Unlock()
		return
	}
	if !nested && p.TurnID != "" {
		child.turnID = p.TurnID
	}
	child.payload.LastActivityAt = time.Now().UTC().Format(time.RFC3339)
	stale := time.Since(child.lastEmit) > childActivityInterval
	s.mu.Unlock()
	if stale {
		s.markChild(child)
	}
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
	child, nested := s.childOwner(threadID)
	if child == nil {
		s.mu.Lock()
		if s.orphans == nil {
			s.orphans = map[string][]rpcEnvelope{}
		}
		if len(s.orphans[threadID]) < 500 && s.orphanBytes+len(env.Params) <= maxOrphanBytes {
			s.orphanBytes += len(env.Params)
			s.orphans[threadID] = append(s.orphans[threadID], env)
		}
		s.mu.Unlock()
		return
	}
	s.noteChildActivity(child, nested, env)
	switch env.Method {
	case "turn/started", "turn/completed":
		s.childTurn(child, threadID, nested, env)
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
		if json.Unmarshal(p.Item, &base) != nil || base.Type == "reasoning" {
			return
		}
		if base.Type == "collabAgentToolCall" || base.Type == "subAgentActivity" {
			s.handleNestedAgent(child, p.Item)
			return
		}
		if base.Type == "userMessage" {
			if nested {
				return
			}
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
		if nested {
			step.ID = threadID + ":" + base.ID
		}
		s.mu.Lock()
		if nested && child.payload.Status != "working" {
			s.mu.Unlock()
			return
		}
		child.putStep(step)
		if step.Kind != "message" {
			child.payload.Label = step.Kind
		} else if status == model.ItemCompleted && !nested {
			var msg model.MessagePayload
			if json.Unmarshal(it.Payload, &msg) == nil && strings.TrimSpace(msg.Text) != "" {
				child.payload.Result = TruncateText(msg.Text)
			}
		}
		s.mu.Unlock()
		s.markChild(child)
	case "thread/settings/updated":
		var p struct {
			Settings struct {
				Model string `json:"model"`
			} `json:"threadSettings"`
		}
		if json.Unmarshal(env.Params, &p) == nil {
			s.setAgentModel(threadID, p.Settings.Model)
		}
	case "model/rerouted":
		var p struct {
			Model string `json:"toModel"`
		}
		if json.Unmarshal(env.Params, &p) == nil {
			s.setAgentModel(threadID, p.Model)
		}
	case "thread/tokenUsage/updated":
		s.recordAgentUsage(threadID, env.Params)
		if nested {
			return
		}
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
	child.timer = time.AfterFunc(wait, func() { s.emitChild(child) })
	s.mu.Unlock()
}

func (s *codexAppSession) emitChild(child *codexChild) {
	s.emitMu.Lock()
	defer s.emitMu.Unlock()
	s.mu.Lock()
	if child.timer != nil {
		child.timer.Stop()
		child.timer = nil
	}
	if !child.dirty {
		s.mu.Unlock()
		return
	}
	child.dirty = false
	child.lastEmit = time.Now()
	it := child.snapshot()
	closed := child.closed
	s.mu.Unlock()
	if s.sink == nil {
		return
	}
	if closed {
		s.sink.ItemCompleted(it)
		return
	}
	EmitItemUpdated(s.sink, it)
}

func (s *codexAppSession) requestApproval(params json.RawMessage, a model.Approval) {
	if s.sink == nil {
		return
	}
	if thread := codexParamsThread(params); s.isChildThread(thread) {
		if child, _ := s.childOwner(thread); child != nil {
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
