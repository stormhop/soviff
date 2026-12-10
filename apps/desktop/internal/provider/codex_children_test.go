package provider

import (
	"encoding/json"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func codexNote(method string, params any) rpcEnvelope {
	raw, _ := json.Marshal(params)
	return rpcEnvelope{Method: method, Params: raw}
}

func TestCodexChildThreadEventsBecomeSubagentSteps(t *testing.T) {
	sink := newRecordingSink()
	s := &codexAppSession{sink: sink, itemIDs: map[string]string{}, startedItems: map[string]bool{}, approvals: map[string]pendingApproval{}, remoteThreadID: "parent", activeTurnID: "turn-1"}
	spawn := map[string]any{"id": "call-1", "type": "collabAgentToolCall", "tool": "spawnAgent", "prompt": "Audit the parser\nlook for bugs", "status": "inProgress", "receiverThreadIds": []string{}, "agentsStates": map[string]any{}}
	s.handleNotification(codexNote("item/started", map[string]any{"threadId": "parent", "item": spawn}))
	s.handleNotification(codexNote("item/started", map[string]any{"threadId": "child", "item": map[string]any{"id": "cmd-1", "type": "commandExecution", "command": "go test ./...", "status": "inProgress"}}))
	spawn["status"] = "completed"
	spawn["receiverThreadIds"] = []string{"child"}
	spawn["agentsStates"] = map[string]any{"child": map[string]string{"status": "running"}}
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "parent", "item": spawn}))
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "child", "item": map[string]any{"id": "cmd-1", "type": "commandExecution", "command": "go test ./...", "status": "completed", "exitCode": 0}}))
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "child", "item": map[string]any{"id": "msg-1", "type": "agentMessage", "text": "Parser looks fine"}}))
	s.handleNotification(codexNote("thread/tokenUsage/updated", map[string]any{"threadId": "child", "tokenUsage": map[string]any{"total": map[string]any{"totalTokens": 4321}}}))
	wait := map[string]any{"id": "call-2", "type": "collabAgentToolCall", "tool": "wait", "status": "completed", "receiverThreadIds": []string{"child"}, "agentsStates": map[string]any{"child": map[string]string{"status": "completed", "message": "Parser looks fine"}}}
	s.handleNotification(codexNote("item/started", map[string]any{"threadId": "parent", "item": wait}))
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "parent", "item": wait}))

	sink.mu.Lock()
	defer sink.mu.Unlock()
	for _, it := range append(append([]model.Item{}, sink.started...), sink.completed...) {
		if it.Kind == model.ItemCommand || it.Kind == model.ItemAssistantMessage {
			t.Fatalf("child item leaked into the parent feed: %+v", it)
		}
	}
	var final *model.Item
	for i := range sink.completed {
		if sink.completed[i].Kind == model.ItemSubagent && sink.completed[i].Status == model.ItemCompleted {
			final = &sink.completed[i]
		}
	}
	if final == nil {
		t.Fatalf("no completed subagent: %+v", sink.completed)
	}
	var payload model.SubagentPayload
	_ = json.Unmarshal(final.Payload, &payload)
	if payload.Name != "Audit the parser" || payload.Result != "Parser looks fine" || payload.TokenCount != 4321 || len(payload.Steps) != 2 {
		t.Fatalf("payload: %+v", payload)
	}
	if payload.Steps[0].Kind != "command" || payload.Steps[0].Status != "completed" || payload.Steps[1].Kind != "message" {
		t.Fatalf("steps: %+v", payload.Steps)
	}
}
