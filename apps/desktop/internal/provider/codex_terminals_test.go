package provider

import (
	"bufio"
	"encoding/json"
	"io"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func codexTerminalSession(sink *recordingSink) *codexAppSession {
	return &codexAppSession{
		sink: sink, itemIDs: map[string]string{}, startedItems: map[string]bool{}, approvals: map[string]pendingApproval{},
		pending: map[int64]pendingRPC{}, remoteThreadID: "thread", remoteTurnID: "remote-turn", activeTurnID: "turn-1", turnDone: make(chan error, 1),
	}
}

func codexExec(status string, extra map[string]any) map[string]any {
	item := map[string]any{"type": "commandExecution", "id": "exec-1", "command": "/bin/zsh -lc 'npm run dev'", "processId": "49199", "source": "unifiedExecStartup", "status": status}
	for k, v := range extra {
		item[k] = v
	}
	return map[string]any{"threadId": "thread", "turnId": "remote-turn", "item": item}
}

func TestCodexCommandStillRunningAtTurnEndBecomesBackgroundTerminal(t *testing.T) {
	sink := newRecordingSink()
	s := codexTerminalSession(sink)
	s.handleNotification(codexNote("item/started", codexExec("inProgress", nil)))
	s.handleNotification(codexNote("item/commandExecution/outputDelta", map[string]any{"threadId": "thread", "turnId": "remote-turn", "itemId": "exec-1", "delta": "ready on :5173\n"}))
	if s.BackgroundBusy() {
		t.Fatal("a command of the running turn counted as background work")
	}
	s.handleNotification(codexNote("turn/completed", map[string]any{"threadId": "thread", "turn": map[string]any{"id": "remote-turn", "status": "completed"}}))
	if err := <-s.turnDone; err != nil {
		t.Fatal(err)
	}
	sink.mu.Lock()
	if len(sink.updated) != 1 {
		sink.mu.Unlock()
		t.Fatalf("expected the command to be marked as background, got %+v", sink.updated)
	}
	update := sink.updated[0]
	sink.mu.Unlock()
	var cmd model.CommandPayload
	_ = json.Unmarshal(update.Payload, &cmd)
	if update.Status != model.ItemInProgress || update.TurnID != "turn-1" || !cmd.Background || cmd.TaskID != "49199" || cmd.Output != "ready on :5173\n" || cmd.Command == "" {
		t.Fatalf("update = %+v payload = %+v", update, cmd)
	}
	if !s.BackgroundBusy() {
		t.Fatal("the pool could unload a session with a running background terminal")
	}

	s.activeTurnID, s.remoteTurnID = "turn-2", "remote-turn-2"
	s.handleNotification(codexNote("item/commandExecution/outputDelta", map[string]any{"threadId": "thread", "turnId": "remote-turn", "itemId": "exec-1", "delta": "compiled\n"}))
	s.handleNotification(codexNote("item/completed", codexExec("completed", map[string]any{"exitCode": 0, "aggregatedOutput": "ready on :5173\ncompiled\n"})))

	sink.mu.Lock()
	defer sink.mu.Unlock()
	last := sink.completed[len(sink.completed)-1]
	_ = json.Unmarshal(last.Payload, &cmd)
	if last.ID != update.ID || last.TurnID != "turn-1" || last.Status != model.ItemCompleted || !cmd.Background || cmd.Output != "ready on :5173\ncompiled\n" {
		t.Fatalf("completion = %+v payload = %+v", last, cmd)
	}
	if s.BackgroundBusy() {
		t.Fatal("a finished terminal still counts as background work")
	}
}

func TestCodexStopTaskTerminatesBackgroundTerminal(t *testing.T) {
	sink := newRecordingSink()
	s := codexTerminalSession(sink)
	reqs, w := io.Pipe()
	s.stdin = w
	s.handleNotification(codexNote("item/started", codexExec("inProgress", nil)))
	s.handleNotification(codexNote("turn/completed", map[string]any{"threadId": "thread", "turn": map[string]any{"id": "remote-turn", "status": "completed"}}))
	<-s.turnDone

	got := make(chan map[string]any, 1)
	go func() {
		line, _ := bufio.NewReader(reqs).ReadBytes('\n')
		var req struct {
			ID     int64          `json:"id"`
			Method string         `json:"method"`
			Params map[string]any `json:"params"`
		}
		_ = json.Unmarshal(line, &req)
		got <- map[string]any{"method": req.Method, "threadId": req.Params["threadId"], "processId": req.Params["processId"]}
		s.mu.Lock()
		p := s.pending[req.ID]
		s.mu.Unlock()
		p.ch <- rpcEnvelope{Result: json.RawMessage(`{"terminated":true}`)}
	}()
	if err := s.StopTask("49199"); err != nil {
		t.Fatal(err)
	}
	req := <-got
	if req["method"] != "thread/backgroundTerminals/terminate" || req["threadId"] != "thread" || req["processId"] != "49199" {
		t.Fatalf("request = %+v", req)
	}
	if err := s.StopTask("other"); err != ErrTaskUnavailable {
		t.Fatalf("unknown task: %v", err)
	}
}

func TestCodexBackgroundTerminalsCloseWhenAppServerExits(t *testing.T) {
	sink := newRecordingSink()
	s := codexTerminalSession(sink)
	s.readerDone = make(chan struct{})
	s.handleNotification(codexNote("item/started", codexExec("inProgress", nil)))
	s.handleNotification(codexNote("turn/completed", map[string]any{"threadId": "thread", "turn": map[string]any{"id": "remote-turn", "status": "completed"}}))
	<-s.turnDone
	s.readLoop(eofReader{})
	sink.mu.Lock()
	defer sink.mu.Unlock()
	last := sink.completed[len(sink.completed)-1]
	if last.Status != model.ItemFailed || last.EndedAs != "interrupted" || last.TurnID != "turn-1" {
		t.Fatalf("terminal left open after the app-server exited: %+v", last)
	}
	if s.BackgroundBusy() {
		t.Fatal("terminal still tracked")
	}
}

type eofReader struct{}

func (eofReader) Read([]byte) (int, error) { return 0, io.EOF }

func TestCodexPlanStepsUseFeedStatuses(t *testing.T) {
	sink := newRecordingSink()
	s := codexTerminalSession(sink)
	s.handleNotification(codexNote("turn/plan/updated", map[string]any{"threadId": "thread", "plan": []map[string]string{{"step": "Read", "status": "completed"}, {"step": "Fix", "status": "inProgress"}, {"step": "Test", "status": "pending"}}}))
	sink.mu.Lock()
	defer sink.mu.Unlock()
	var plan model.PlanPayload
	_ = json.Unmarshal(sink.completed[0].Payload, &plan)
	if plan.Steps[0].Status != "completed" || plan.Steps[1].Status != "in_progress" || plan.Steps[2].Status != "pending" {
		t.Fatalf("plan = %+v", plan.Steps)
	}
}
