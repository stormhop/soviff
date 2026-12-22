package provider

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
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

func TestCodexSubAgentActivityBecomesSubagentCard(t *testing.T) {
	sink := newRecordingSink()
	s := &codexAppSession{sink: sink, itemIDs: map[string]string{}, startedItems: map[string]bool{}, approvals: map[string]pendingApproval{}, remoteThreadID: "parent", activeTurnID: "turn-1"}
	started := map[string]any{"type": "subAgentActivity", "id": "call-1", "kind": "started", "agentThreadId": "child", "agentPath": "/root/list_files", "model": "gpt-6-luna"}
	s.handleNotification(codexNote("item/started", map[string]any{"threadId": "parent", "item": started}))
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "parent", "item": started}))
	wait := map[string]any{"type": "collabAgentToolCall", "id": "call-2", "tool": "wait", "status": "inProgress", "senderThreadId": "parent"}
	s.handleNotification(codexNote("item/started", map[string]any{"threadId": "parent", "item": wait}))
	s.handleNotification(codexNote("item/started", map[string]any{"threadId": "child", "item": map[string]any{"type": "commandExecution", "id": "exec-1", "command": "/bin/zsh -lc ls", "status": "inProgress"}}))
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "child", "item": map[string]any{"type": "commandExecution", "id": "exec-1", "command": "/bin/zsh -lc ls", "status": "completed", "exitCode": 0}}))
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "child", "item": map[string]any{"type": "agentMessage", "id": "msg-1", "text": "The folder is empty."}}))
	done := map[string]any{"type": "subAgentActivity", "id": "subagent-completed-1", "kind": "completed", "agentThreadId": "child", "agentPath": "/root/list_files"}
	s.handleNotification(codexNote("item/started", map[string]any{"threadId": "parent", "item": done}))
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "parent", "item": done}))
	wait["status"] = "completed"
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "parent", "item": wait}))

	sink.mu.Lock()
	defer sink.mu.Unlock()
	cards := map[string]bool{}
	for _, it := range append(append([]model.Item{}, sink.started...), sink.completed...) {
		if it.Kind != model.ItemSubagent {
			t.Fatalf("unexpected item in the parent feed: %+v", it)
		}
		cards[it.ID] = true
	}
	if len(cards) != 1 {
		t.Fatalf("expected one subagent card, got %d", len(cards))
	}
	final := sink.completed[len(sink.completed)-1]
	var payload model.SubagentPayload
	_ = json.Unmarshal(final.Payload, &payload)
	if final.Status != model.ItemCompleted || payload.Name != "list files" || payload.Result != "The folder is empty." || len(payload.Steps) != 2 || payload.Steps[0].Title != "ls" {
		t.Fatalf("final = %+v payload = %+v", final, payload)
	}
}

func TestCodexNestedSubagentsReportToTheirParentCard(t *testing.T) {
	sink := newRecordingSink()
	s := &codexAppSession{sink: sink, itemIDs: map[string]string{}, startedItems: map[string]bool{}, approvals: map[string]pendingApproval{}, remoteThreadID: "parent", activeTurnID: "turn-1"}
	item := func(thread string, value map[string]any) {
		s.handleNotification(codexNote("item/completed", map[string]any{"threadId": thread, "item": value}))
	}
	activity := func(kind, thread string) map[string]any {
		return map[string]any{"type": "subAgentActivity", "id": kind + thread, "kind": kind, "agentThreadId": thread, "agentPath": "/root/" + thread}
	}
	item("parent", activity("started", "child"))
	item("inner", map[string]any{"type": "commandExecution", "id": "exec-1", "command": "ls", "status": "completed"})
	item("child", activity("started", "inner"))
	item("inner", map[string]any{"type": "agentMessage", "id": "msg-1", "text": "Inner answer"})
	item("child", map[string]any{"type": "agentMessage", "id": "msg-1", "text": "Child answer"})
	item("child", activity("completed", "inner"))
	if len(s.orphans) != 0 || s.orphanBytes != 0 {
		t.Fatalf("nested events stayed queued: %d threads, %d bytes", len(s.orphans), s.orphanBytes)
	}
	item("parent", activity("completed", "child"))
	completed := len(sink.completed)
	item("inner", map[string]any{"type": "commandExecution", "id": "late", "command": "ls", "status": "completed"})
	if len(s.orphans) != 0 || s.children["child"].timer != nil || len(sink.completed) != completed {
		t.Fatal("late nested event reopened the finished card")
	}
	var payload model.SubagentPayload
	_ = json.Unmarshal(sink.completed[completed-1].Payload, &payload)
	if payload.Result != "Child answer" || len(payload.Steps) != 4 || payload.Steps[0].Kind != "subagent" || payload.Steps[0].Title != "inner" || payload.Steps[0].Status != "completed" {
		t.Fatalf("payload: %+v", payload)
	}
}

func TestCodexUnclaimedChildEventsAreBounded(t *testing.T) {
	s := &codexAppSession{remoteThreadID: "parent", activeTurnID: "turn-1", itemIDs: map[string]string{}, startedItems: map[string]bool{}}
	output := strings.Repeat("x", 100_000)
	for i := range 200 {
		s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "unknown", "item": map[string]any{"type": "commandExecution", "id": i, "aggregatedOutput": output}}))
	}
	if len(s.orphans["unknown"]) == 0 || s.orphanBytes > maxOrphanBytes {
		t.Fatalf("queued %d bytes", s.orphanBytes)
	}
	s.handleNotification(codexNote("turn/completed", map[string]any{"threadId": "parent", "turn": map[string]any{"id": "remote", "status": "interrupted"}}))
	if len(s.orphans) != 0 || s.orphanBytes != 0 {
		t.Fatal("unclaimed events survived the turn")
	}
}
