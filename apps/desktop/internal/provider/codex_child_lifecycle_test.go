package provider

import (
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func childSession(t *testing.T) (*codexAppSession, *recordingSink) {
	t.Helper()
	sink := newRecordingSink()
	s := &codexAppSession{sink: sink, itemIDs: map[string]string{}, startedItems: map[string]bool{}, approvals: map[string]pendingApproval{}, pending: map[int64]pendingRPC{}, readerDone: make(chan struct{}), remoteThreadID: "parent", activeTurnID: "turn-1"}
	s.sampleUnsupported.Store(true)
	s.handleNotification(codexNote("item/completed", map[string]any{"threadId": "parent", "item": map[string]any{"type": "subAgentActivity", "id": "call-1", "kind": "started", "agentThreadId": "child", "agentPath": "/root/child"}}))
	childCommand(s, "exec-1")
	return s, sink
}

func childCommand(s *codexAppSession, id string) {
	s.handleNotification(codexNote("item/started", map[string]any{"threadId": "child", "turnId": "child-turn", "item": map[string]any{"type": "commandExecution", "id": id, "command": "sleep 100", "status": "inProgress"}}))
}

func finishTurn(s *codexAppSession, thread, status string) {
	s.handleNotification(codexNote("turn/completed", map[string]any{"threadId": thread, "turn": map[string]any{"id": "done", "status": status}}))
}

func lastCard(t *testing.T, sink *recordingSink) (model.Item, model.SubagentPayload) {
	t.Helper()
	sink.mu.Lock()
	defer sink.mu.Unlock()
	if len(sink.completed) == 0 {
		t.Fatal("no finished card")
	}
	it := sink.completed[len(sink.completed)-1]
	var payload model.SubagentPayload
	if err := json.Unmarshal(it.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	return it, payload
}

func TestCodexSubagentOutlivesTheParentTurn(t *testing.T) {
	s, sink := childSession(t)
	finishTurn(s, "parent", "completed")
	if !s.children["child"].payload.Background || !s.BackgroundBusy() {
		t.Fatal("running subagent was not kept in the background")
	}
	finishTurn(s, "child", "completed")
	it, payload := lastCard(t, sink)
	if it.Status != model.ItemCompleted || payload.Status != "completed" || payload.Steps[0].Status != "completed" || s.BackgroundBusy() {
		t.Fatalf("card: %+v %+v", it, payload)
	}
	childCommand(s, "late")
	time.Sleep(agentEmitInterval + 100*time.Millisecond)
	if it, _ = lastCard(t, sink); it.Status != model.ItemCompleted || !s.children["child"].closed {
		t.Fatalf("late event reopened the card: %+v", it)
	}
	s.handleNotification(codexNote("turn/started", map[string]any{"threadId": "child", "turn": map[string]any{"id": "second"}}))
	if s.children["child"].closed || !s.BackgroundBusy() {
		t.Fatal("a follow-up turn did not reopen the subagent")
	}
}

func TestCodexExitClosesRunningSubagents(t *testing.T) {
	s, sink := childSession(t)
	finishTurn(s, "parent", "completed")
	reader, writer := io.Pipe()
	_ = writer.Close()
	s.readLoop(reader)
	it, payload := lastCard(t, sink)
	if it.Status != model.ItemFailed || it.EndedAs != "interrupted" || payload.Steps[0].Status != "failed" || s.BackgroundBusy() {
		t.Fatalf("card: %+v %+v", it, payload)
	}
}

func TestStoppingTheTurnStopsItsSubagents(t *testing.T) {
	s, sink := childSession(t)
	s.children["child"].turnID = ""
	finishTurn(s, "parent", "interrupted")
	it, payload := lastCard(t, sink)
	if it.Status != model.ItemFailed || it.EndedAs != "stopped" || payload.Status != "stopped" {
		t.Fatalf("card: %+v %+v", it, payload)
	}
}

type rpcReplies struct {
	s       *codexAppSession
	errText string
	calls   []map[string]any
}

func (r *rpcReplies) Write(data []byte) (int, error) {
	var call struct {
		ID     int64
		Method string
		Params map[string]any
	}
	_ = json.Unmarshal(data, &call)
	r.calls = append(r.calls, call.Params)
	raw := `{"id":1,"result":{}}`
	if r.errText != "" {
		raw = `{"id":1,"error":{"code":-32600,"message":"` + r.errText + `"}}`
	}
	var reply rpcEnvelope
	_ = json.Unmarshal([]byte(raw), &reply)
	r.s.mu.Lock()
	ch := r.s.pending[call.ID].ch
	r.s.mu.Unlock()
	ch <- reply
	return len(data), nil
}

func (r *rpcReplies) Close() error { return nil }

func TestStopOneCodexSubagent(t *testing.T) {
	for name, test := range map[string]struct {
		errText string
		closed  bool
	}{
		"accepted":         {"", true},
		"already finished": {"no active turn to interrupt", true},
		"rejected":         {"permission denied", false},
	} {
		t.Run(name, func(t *testing.T) {
			s, sink := childSession(t)
			replies := &rpcReplies{s: s, errText: test.errText}
			s.stdin = replies
			if s.children["child"].payload.TaskID != "child" {
				t.Fatal("the card has no stop target")
			}
			err := s.StopTask("child")
			if (err == nil) != test.closed || s.children["child"].closed != test.closed {
				t.Fatalf("closed=%v err=%v", s.children["child"].closed, err)
			}
			if len(replies.calls) != 1 || replies.calls[0]["threadId"] != "child" || replies.calls[0]["turnId"] != "child-turn" {
				t.Fatalf("calls: %v", replies.calls)
			}
			if test.closed {
				if it, _ := lastCard(t, sink); it.EndedAs != "stopped" {
					t.Fatalf("card: %+v", it)
				}
			}
		})
	}
}
