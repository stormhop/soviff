package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestCodexTurnStartPolicies(t *testing.T) {
	cases := []struct {
		mode     string
		approval string
		sandbox  string
		reviewer string
	}{
		{mode: "", approval: "on-request", sandbox: "readOnly", reviewer: "user"},
		{mode: "auto", approval: "on-request", sandbox: "workspaceWrite", reviewer: "auto_review"},
		{mode: "ask", approval: "on-request", sandbox: "readOnly", reviewer: "user"},
		{mode: "plan", approval: "never", sandbox: "readOnly"},
		{mode: TeamReadOnly, approval: "never", sandbox: "readOnly"},
		{mode: "own"},
		{mode: "accept-edits", approval: "on-request", sandbox: "readOnly", reviewer: "user"},
		{mode: "full-access", approval: "never", sandbox: "dangerFullAccess"},
	}
	for _, tc := range cases {
		t.Run(tc.mode, func(t *testing.T) {
			serverInput, input := io.Pipe()
			output, serverOutput := io.Pipe()
			defer serverInput.Close()
			defer input.Close()
			defer output.Close()
			requests := make(chan json.RawMessage, 1)
			serverDone := make(chan struct{})
			go func() {
				defer close(serverDone)
				line, err := bufio.NewReader(serverInput).ReadBytes('\n')
				if err != nil {
					return
				}
				var request struct {
					ID     json.RawMessage `json:"id"`
					Method string          `json:"method"`
					Params json.RawMessage `json:"params"`
				}
				if json.Unmarshal(line, &request) != nil || request.Method != "turn/start" {
					return
				}
				requests <- request.Params
				response, _ := json.Marshal(map[string]any{
					"id":     request.ID,
					"result": map[string]any{"turn": map[string]string{"id": "remote-turn"}},
				})
				_, _ = fmt.Fprintf(serverOutput, "%s\n", response)
				_, _ = serverOutput.Write([]byte("{\"method\":\"turn/completed\",\"params\":{\"threadId\":\"remote-thread\",\"turn\":{\"id\":\"remote-turn\",\"status\":\"completed\"}}}\n"))
			}()
			session := &codexAppSession{
				cfg:            SessionConfig{Workspace: t.TempDir()},
				stdin:          input,
				pending:        map[int64]pendingRPC{},
				approvals:      map[string]pendingApproval{},
				remoteThreadID: "remote-thread",
				turns:          map[string]string{},
				itemIDs:        map[string]string{},
				startedItems:   map[string]bool{},
				readerDone:     make(chan struct{}),
				sink:           newRecordingSink(),
			}
			mode := tc.mode
			if mode == TeamReadOnly {
				session.cfg.PermissionMode = mode
				mode = "full-access"
				params := map[string]any{}
				applyCodexPolicy(params, session.cfg.PermissionMode, false, false)
				if params["sandbox"] != "read-only" || params["approvalPolicy"] != "never" {
					t.Fatal(params)
				}
			}
			go session.readLoop(output)
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			if err := session.SendTurn(ctx, TurnInput{TurnID: "turn", Prompt: "test", Settings: model.TurnSettings{Mode: mode}}); err != nil {
				t.Fatal(err)
			}
			params := <-requests
			var wire struct {
				ApprovalPolicy    string `json:"approvalPolicy"`
				ApprovalsReviewer string `json:"approvalsReviewer"`
				SandboxPolicy     struct {
					Type string `json:"type"`
				} `json:"sandboxPolicy"`
			}
			if err := json.Unmarshal(params, &wire); err != nil {
				t.Fatal(err)
			}
			if wire.ApprovalPolicy != tc.approval || wire.SandboxPolicy.Type != tc.sandbox || wire.ApprovalsReviewer != tc.reviewer {
				t.Fatalf("unexpected turn/start policy for mode %q: %+v", tc.mode, wire)
			}
			_ = serverOutput.Close()
			<-serverDone
			<-session.readerDone
		})
	}
}

func TestCodexExecFallbackRejectsInteractiveModesBeforeCommand(t *testing.T) {
	for _, mode := range []string{"", "auto", "ask"} {
		t.Run(mode, func(t *testing.T) {
			dir := t.TempDir()
			marker := filepath.Join(dir, "exec-started")
			binary := filepath.Join(dir, "codex")
			script := "#!/bin/sh\nif [ \"$1\" = \"app-server\" ]; then exit 2; fi\nprintf started > exec-started\n"
			binary = testcli.Script(t, binary, script)
			session, err := NewCodexAdapter().Open(context.Background(), SessionConfig{Binary: binary, Workspace: dir}, newRecordingSink())
			if err != nil {
				t.Fatal(err)
			}
			defer session.Close()
			err = session.SendTurn(context.Background(), TurnInput{TurnID: "turn", Prompt: "must not run", Settings: model.TurnSettings{Mode: mode}})
			if err == nil || !strings.Contains(err.Error(), "Default permissions") || !strings.Contains(err.Error(), "Read-only") {
				t.Fatalf("expected an explicit app-server approval error, got %v", err)
			}
			if _, err := os.Stat(marker); !os.IsNotExist(err) {
				t.Fatalf("legacy exec command ran before refusal: %v", err)
			}
		})
	}
}

func TestCodexCapabilitiesExposeThreeModes(t *testing.T) {
	got := NewCodexAdapter().Capabilities("").Modes
	want := []string{"ask", "auto", "full-access", "own"}
	if !slices.Equal(got, want) {
		t.Fatalf("expected Codex modes %v, got %v", want, got)
	}
}

type recordingSink struct {
	mu         sync.Mutex
	remoteIDs  []string
	started    []model.Item
	deltas     []string
	completed  []model.Item
	updated    []model.Item
	approvals  []model.Approval
	resolved   []string
	usages     []model.Usage
	errors     []string
	approvalCh chan model.Approval
}

type approvalBuffer struct {
	bytes.Buffer
}

func (b *approvalBuffer) Close() error { return nil }

func newRecordingSink() *recordingSink {
	return &recordingSink{approvalCh: make(chan model.Approval, 8)}
}

func (s *recordingSink) RemoteID(id string) {
	s.mu.Lock()
	s.remoteIDs = append(s.remoteIDs, id)
	s.mu.Unlock()
}

func (s *recordingSink) ItemStarted(item model.Item) {
	s.mu.Lock()
	s.started = append(s.started, item)
	s.mu.Unlock()
}

func (s *recordingSink) ItemDelta(turnID, itemID, delta string) {
	s.mu.Lock()
	s.deltas = append(s.deltas, delta)
	s.mu.Unlock()
}

func (s *recordingSink) ItemCompleted(item model.Item) {
	s.mu.Lock()
	s.completed = append(s.completed, item)
	s.mu.Unlock()
}

func (s *recordingSink) ItemUpdated(item model.Item) {
	s.mu.Lock()
	s.updated = append(s.updated, item)
	s.mu.Unlock()
}

func (s *recordingSink) ApprovalRequested(a model.Approval) {
	s.mu.Lock()
	s.approvals = append(s.approvals, a)
	s.mu.Unlock()
	select {
	case s.approvalCh <- a:
	default:
	}
}

func (s *recordingSink) ApprovalResolved(id, decision string) {
	s.mu.Lock()
	s.resolved = append(s.resolved, id+":"+decision)
	s.mu.Unlock()
}

func (s *recordingSink) UsageUpdated(turnID string, u model.Usage) {
	s.mu.Lock()
	s.usages = append(s.usages, u)
	s.mu.Unlock()
}

func (s *recordingSink) Error(turnID, message, code, resetAt string) {
	s.mu.Lock()
	s.errors = append(s.errors, message)
	s.mu.Unlock()
}

func TestCodexAsyncQuestionsAreInteractiveOnlyOnCompletion(t *testing.T) {
	sink := newRecordingSink()
	s := &codexAppSession{cfg: SessionConfig{ThreadID: "worker"}, sink: sink, activeTurnID: "turn", remoteThreadID: "remote", itemIDs: map[string]string{}, startedItems: map[string]bool{}}
	item := map[string]any{"id": "call-1", "type": "agentMessage", "phase": "final_answer", "text": "May I change the test?\n- Yes\n- No", "delivery": "async", "questions": []any{
		map[string]any{"title": "May I change the test?", "options": []string{"Yes", "No"}},
		map[string]any{"title": "Which test?", "options": nil},
	}}
	params := map[string]any{"threadId": "remote", "item": item}
	s.handleNotification(codexNote("item/started", params))
	if len(sink.approvals) != 0 {
		t.Fatal("premature question")
	}
	s.handleNotification(codexNote("item/completed", params))
	if len(sink.approvals) != 1 || len(sink.completed) != 1 || sink.completed[0].Kind != model.ItemApproval {
		t.Fatal(sink.approvals, sink.completed)
	}
	a := sink.approvals[0]
	if !a.IsAsyncQuestion() || !a.PersonOnly || a.ThreadID != "worker" || a.TurnID != "turn" || a.ItemID != sink.completed[0].ID || len(a.Questions) != 2 || len(a.Questions[0].Options) != 2 || a.Questions[0].Options[1].Label != "No" || !a.Questions[1].FreeText {
		t.Fatal(a)
	}
	for _, key := range []string{"delivery", "questions"} {
		value := item[key]
		delete(item, key)
		item["id"] = key
		s.handleNotification(codexNote("item/completed", params))
		if len(sink.approvals) != 1 || sink.completed[len(sink.completed)-1].Kind != model.ItemAssistantMessage {
			t.Fatal(sink.approvals, sink.completed)
		}
		item[key] = value
	}
}

func TestCodexTurnFailureIsReportedOnce(t *testing.T) {
	makeSession := func() (*codexAppSession, *recordingSink, chan error) {
		sink := newRecordingSink()
		done := make(chan error, 1)
		return &codexAppSession{sink: sink, activeTurnID: "turn", remoteTurnID: "remote-turn", turnDone: done}, sink, done
	}
	writeError := func(s *codexAppSession, message, code string) {
		params, _ := json.Marshal(map[string]any{"willRetry": false, "error": map[string]string{"message": message, "codexErrorInfo": code}})
		s.handleNotification(rpcEnvelope{Method: "error", Params: params})
	}
	complete := func(s *codexAppSession, status, message, code string) {
		params, _ := json.Marshal(map[string]any{"turn": map[string]any{"id": "remote-turn", "status": status, "error": map[string]string{"message": message, "codexErrorInfo": code}}})
		s.handleNotification(rpcEnvelope{Method: "turn/completed", Params: params})
	}
	t.Run("same error", func(t *testing.T) {
		s, sink, done := makeSession()
		writeError(s, "The model is not supported", "modelNotFound")
		writeError(s, "The model is not supported", "modelNotFound")
		complete(s, "failed", "The model is not supported", "modelNotFound")
		if err := <-done; err == nil || !strings.Contains(err.Error(), "not supported") {
			t.Fatalf("turn result error = %v", err)
		}
		if len(sink.errors) != 0 {
			t.Fatalf("failed turn duplicated its error item: %v", sink.errors)
		}
		writeError(s, "The model is not supported", "modelNotFound")
		if len(sink.errors) != 0 {
			t.Fatalf("late duplicate was emitted: %v", sink.errors)
		}
	})
	t.Run("quota remains a limit without a final reason", func(t *testing.T) {
		s, sink, done := makeSession()
		writeError(s, "Out of tokens", "usageLimitExceeded")
		complete(s, "failed", "", "")
		if err := <-done; err == nil || !strings.Contains(err.Error(), "usage limit") || len(sink.errors) > 0 {
			t.Fatal(err, sink.errors)
		}
	})
	t.Run("a late report from an earlier turn cannot contaminate the next", func(t *testing.T) {
		s, sink, done := makeSession()
		s.handleNotification(rpcEnvelope{Method: "error", Params: json.RawMessage(`{"turnId":"earlier","error":{"message":"previous failure","codexErrorInfo":"modelNotFound"}}`)})
		complete(s, "completed", "", "")
		if err := <-done; err != nil || len(sink.errors) != 0 {
			t.Fatal(err, sink.errors)
		}
	})
	t.Run("structured model refusal", func(t *testing.T) {
		s, _, done := makeSession()
		writeError(s, "Not permitted", "modelNotFound")
		complete(s, "failed", "", "")
		if err := <-done; err == nil || !strings.HasPrefix(err.Error(), "Model not found:") {
			t.Fatal(err)
		}
	})
	t.Run("empty turn failure", func(t *testing.T) {
		s, sink, done := makeSession()
		writeError(s, "The model is not supported", "modelNotFound")
		complete(s, "failed", "", "")
		if err := <-done; err == nil || !strings.Contains(err.Error(), "not supported") {
			t.Fatalf("turn result lost the deferred cause: %v", err)
		}
		if len(sink.errors) != 0 {
			t.Fatalf("failed turn duplicated its error item: %v", sink.errors)
		}
	})
	t.Run("different errors", func(t *testing.T) {
		s, sink, done := makeSession()
		writeError(s, "The model is not supported", "modelNotFound")
		writeError(s, "A second provider error", "providerFailure")
		complete(s, "failed", "", "")
		if err := <-done; err == nil || !strings.Contains(err.Error(), "not supported") || !strings.Contains(err.Error(), "second provider error") {
			t.Fatalf("distinct causes were not retained: %v", err)
		}
		if len(sink.errors) != 0 {
			t.Fatalf("failed turn duplicated its error items: %v", sink.errors)
		}
	})
	t.Run("completed turn emits once", func(t *testing.T) {
		s, sink, done := makeSession()
		writeError(s, "The model is not supported", "modelNotFound")
		complete(s, "completed", "", "")
		if err := <-done; err != nil {
			t.Fatalf("completed turn error = %v", err)
		}
		if len(sink.errors) != 1 || sink.errors[0] != "The model is not supported" {
			t.Fatalf("completed turn errors = %v", sink.errors)
		}
	})
}

var (
	fakeBinOnce sync.Once
	fakeBinPath string
	fakeBinErr  error
)

func TestMain(m *testing.M) {
	code := m.Run()
	if fakeBinPath != "" {
		if err := os.RemoveAll(filepath.Dir(fakeBinPath)); err != nil {
			fmt.Fprintln(os.Stderr, err)
			code = 1
		}
	}
	os.Exit(code)
}

func buildFakeAgent(t *testing.T) string {
	t.Helper()
	fakeBinOnce.Do(func() {
		dir, err := os.MkdirTemp("", "soviff-fakeagent-*")
		if err != nil {
			fakeBinErr = err
			return
		}
		fakeBinPath = filepath.Join(dir, "fakeagent")
		if runtime.GOOS == "windows" {
			fakeBinPath += ".exe"
		}
		cmd := exec.Command("go", "build", "-o", fakeBinPath, "../../cmd/fakeagent")
		if b, err := cmd.CombinedOutput(); err != nil {
			fakeBinErr = fmt.Errorf("%w: %s", err, b)
		}
	})
	if fakeBinErr != nil || fakeBinPath == "" {
		t.Fatalf("failed to build fakeagent: %v", fakeBinErr)
	}
	return fakeBinPath
}

func writeScenario(t *testing.T, lines ...string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "scenario.jsonl")
	if err := os.WriteFile(p, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCodexAppServerStreamingUsageAndResume(t *testing.T) {
	bin := buildFakeAgent(t)
	ws := t.TempDir()
	outside := filepath.Join(t.TempDir(), "outside.txt")
	scenario := writeScenario(t,
		`{"op":"reasoning_delta","text":"Step 1. "}`,
		`{"op":"reasoning_delta","text":"Step 2."}`,
		`{"op":"text_delta","text":"Hello "}`,
		`{"op":"text_delta","text":"world"}`,
		`{"op":"command","command":"go test","output":"PASS\n","exitCode":0}`,
		`{"op":"file_change","path":"app.go","kind":"update","content":"package main\n","write":true}`,
		`{"op":"file_change","path":`+string(rawJSON(outside))+`,"kind":"add"}`,
		`{"op":"file_change","path":".git/config","kind":"update"}`,
		`{"op":"plan","explanation":"Main plan","steps":[{"step":"Inspect","status":"completed"},{"step":"Edit","status":"in_progress"}]}`,
		`{"op":"usage","input":2500,"output_tokens":400,"cached":500,"context":2900,"window":200000}`,
		`{"op":"turn_separator"}`,
		`{"op":"echo_meta"}`,
	)

	adapter := NewFakeAdapter()
	sink := newRecordingSink()
	sess, err := adapter.Open(context.Background(), SessionConfig{
		ThreadID:     "t-1",
		Workspace:    ws,
		ProviderID:   "fake",
		ProviderName: "Fake Codex",
		Binary:       bin,
		Scenario:     scenario,
		Model:        "fake-pro",
	}, sink)
	if err != nil {
		t.Fatal(err)
	}

	if err := sess.SendTurn(context.Background(), TurnInput{
		TurnID:   "turn-1",
		Prompt:   "first turn",
		Settings: model.TurnSettings{Mode: "auto", Effort: "high"},
	}); err != nil {
		_ = sess.Close()
		t.Fatal(err)
	}

	if err := sess.Compact(); err != nil {
		_ = sess.Close()
		t.Fatalf("compact failed: %v", err)
	}

	sink.mu.Lock()
	remoteID := ""
	if len(sink.remoteIDs) > 0 {
		remoteID = sink.remoteIDs[0]
	}
	deltasJoined := strings.Join(sink.deltas, "")
	usages := append([]model.Usage(nil), sink.usages...)
	completed := append([]model.Item(nil), sink.completed...)
	sink.mu.Unlock()

	if remoteID == "" {
		_ = sess.Close()
		t.Fatal("missing remote thread id")
	}
	if !strings.Contains(deltasJoined, "Hello world") || !strings.Contains(deltasJoined, "Step 1. Step 2.") {
		_ = sess.Close()
		t.Fatalf("unexpected deltas: %q", deltasJoined)
	}
	if len(usages) == 0 || usages[0].ContextWindow != 200000 || usages[0].ContextTokens != 2900 || usages[0].CostKnown {
		_ = sess.Close()
		t.Fatalf("unexpected usage: %+v", usages)
	}

	foundPlan := false
	foundFile := false
	for _, it := range completed {
		raw := string(it.Payload)
		if strings.Contains(raw, outside) || strings.Contains(raw, ".git/config") {
			_ = sess.Close()
			t.Fatalf("leaked outside or .git path: %s", raw)
		}
		if it.Kind == model.ItemPlan {
			foundPlan = true
		}
		if it.Kind == model.ItemFileChange {
			var fc model.FileChangePayload
			if json.Unmarshal(it.Payload, &fc) == nil && len(fc.Changes) == 1 && fc.Changes[0].Path == "app.go" {
				foundFile = true
			}
		}
	}
	if !foundPlan || !foundFile {
		_ = sess.Close()
		t.Fatalf("missing plan=%v or file=%v in %+v", foundPlan, foundFile, completed)
	}
	_ = sess.Close()

	scenario2 := writeScenario(t, `{"op":"echo_meta"}`)
	sink2 := newRecordingSink()
	sess2, err := adapter.Open(context.Background(), SessionConfig{
		ThreadID:     "t-1",
		Workspace:    ws,
		RemoteID:     remoteID,
		ProviderID:   "fake",
		ProviderName: "Fake Codex",
		Binary:       bin,
		Scenario:     scenario2,
		Model:        "fake-pro",
	}, sink2)
	if err != nil {
		t.Fatal(err)
	}
	defer sess2.Close()

	if err := sess2.SendTurn(context.Background(), TurnInput{
		TurnID:   "turn-2",
		Prompt:   "second turn",
		Settings: model.TurnSettings{Mode: "plan", Effort: "ultra", ServiceTier: "priority"},
	}); err != nil {
		t.Fatal(err)
	}
	rollbackSession, ok := sess2.(RollbackSession)
	if !ok {
		t.Fatal("fake app-server session does not support rollback")
	}
	if err := rollbackSession.Rollback(context.Background(), "turn-2"); err != nil {
		t.Fatalf("thread revert failed: %v", err)
	}
	sink2.mu.Lock()
	var finalText string
	for _, it := range sink2.completed {
		if it.Kind == model.ItemAssistantMessage {
			var msg model.MessagePayload
			if json.Unmarshal(it.Payload, &msg) == nil {
				finalText += msg.Text
			}
		}
	}
	sink2.mu.Unlock()
	if !strings.Contains(finalText, "effort=ultra model=fake-pro tier=priority resumed=true") {
		t.Fatalf("expected resumed=true after restart, got %q", finalText)
	}
}

func TestCodexAppServerApprovalsAllowAndDeny(t *testing.T) {
	bin := buildFakeAgent(t)
	ws := t.TempDir()
	scenario := writeScenario(t,
		`{"op":"approval","kind":"file_change","path":"allowed.txt","content":"yes","write":true,"reason":"Write allowed.txt","after_accept":"wrote allowed","after_decline":"declined allowed"}`,
		`{"op":"approval","kind":"file_change","path":"denied.txt","content":"no","write":true,"reason":"Write denied.txt","after_accept":"wrote denied","after_decline":"declined denied"}`,
	)

	adapter := NewFakeAdapter()
	sink := newRecordingSink()
	sess, err := adapter.Open(context.Background(), SessionConfig{
		ThreadID:     "t-app",
		Workspace:    ws,
		ProviderID:   "fake",
		ProviderName: "Fake Codex",
		Binary:       bin,
		Scenario:     scenario,
	}, sink)
	if err != nil {
		t.Fatal(err)
	}
	defer sess.Close()

	errCh := make(chan error, 1)
	go func() {
		errCh <- sess.SendTurn(context.Background(), TurnInput{
			TurnID:   "turn-app",
			Prompt:   "modify files",
			Settings: model.TurnSettings{Mode: "ask"},
		})
	}()

	select {
	case app1 := <-sink.approvalCh:
		if err := sess.RespondApproval(app1.ID, Decision{Action: "allow"}); err != nil {
			t.Fatal(err)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("first approval never arrived")
	}

	select {
	case app2 := <-sink.approvalCh:
		if err := sess.RespondApproval(app2.ID, Decision{Action: "deny"}); err != nil {
			t.Fatal(err)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("second approval never arrived")
	}

	if err := <-errCh; err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(ws, "allowed.txt")); err != nil || string(b) != "yes" {
		t.Fatalf("allowed file not written: %q %v", b, err)
	}
	if _, err := os.Stat(filepath.Join(ws, "denied.txt")); !os.IsNotExist(err) {
		t.Fatal("denied file was modified")
	}
}

func TestClaudePermissionPromptWaitsForDecision(t *testing.T) {
	sink := newRecordingSink()
	session := &claudeSession{cfg: SessionConfig{ThreadID: "thread", Workspace: t.TempDir()}, sink: sink, turnID: "turn"}
	prompt, err := startPermissionPrompt(session)
	if err != nil {
		t.Fatal(err)
	}
	defer prompt.Close()
	payload := []byte(`{"tool_name":"Bash","tool_input":{"command":"git status"}}`)
	request, err := http.NewRequest(http.MethodPost, "http://permission/permission", bytes.NewReader(payload))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer "+prompt.token)
	responseCh := make(chan *http.Response, 1)
	errCh := make(chan error, 1)
	go func() {
		response, requestErr := (&http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return net.Dial("tcp", prompt.address)
		}}}).Do(request)
		if requestErr != nil {
			errCh <- requestErr
			return
		}
		responseCh <- response
	}()
	var approval model.Approval
	select {
	case approval = <-sink.approvalCh:
	case err := <-errCh:
		t.Fatal(err)
	case <-time.After(2 * time.Second):
		t.Fatal("permission request did not reach the approval sink")
	}
	if approval.Tool != "Bash" || approval.Command != "git status" || approval.TurnID != "turn" {
		t.Fatalf("unexpected approval payload: %+v", approval)
	}
	if err := session.RespondApproval(approval.ID, Decision{Action: "allow"}); err != nil {
		t.Fatal(err)
	}
	select {
	case response := <-responseCh:
		defer response.Body.Close()
		var result map[string]any
		if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		if result["behavior"] != "allow" || result["updatedInput"] == nil {
			t.Fatalf("unexpected permission prompt result: %+v", result)
		}
	case err := <-errCh:
		t.Fatal(err)
	case <-time.After(2 * time.Second):
		t.Fatal("permission request did not return after approval")
	}
}

func TestCodexPermissionApprovalReturnsExactRequestedPermissions(t *testing.T) {
	permissions := json.RawMessage(`{"fileSystem":{"write":["src/one.txt"],"entries":[{"access":"write","path":{"type":"glob_pattern","pattern":"docs/*.md"}}],"globScanMaxDepth":3},"network":{"enabled":true}}`)
	for _, test := range []struct {
		name   string
		action string
		want   string
	}{
		{name: "allow", action: "allow", want: `{"fileSystem":{"write":["src/one.txt"],"entries":[{"access":"write","path":{"type":"glob_pattern","pattern":"docs/*.md"}}],"globScanMaxDepth":3},"network":{"enabled":true}}`},
		{name: "deny", action: "deny", want: `{}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			writer := &approvalBuffer{}
			session := &codexAppSession{
				stdin:     writer,
				approvals: map[string]pendingApproval{"approval": {rpcID: json.RawMessage(`1`), method: "item/permissions/requestApproval", permissions: permissions}},
			}
			if err := session.RespondApproval("approval", Decision{Action: test.action}); err != nil {
				t.Fatal(err)
			}
			_ = writer.Close()
			var response struct {
				Result struct {
					Permissions json.RawMessage `json:"permissions"`
					Scope       string          `json:"scope"`
				} `json:"result"`
			}
			if err := json.Unmarshal(writer.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			var got any
			var want any
			if err := json.Unmarshal(response.Result.Permissions, &got); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal([]byte(test.want), &want); err != nil {
				t.Fatal(err)
			}
			gotJSON, _ := json.Marshal(got)
			wantJSON, _ := json.Marshal(want)
			if string(gotJSON) != string(wantJSON) || response.Result.Scope != "turn" {
				t.Fatalf("unexpected permission response: %s scope=%q", response.Result.Permissions, response.Result.Scope)
			}
		})
	}
}

func TestCodexAppServerInterruptKeepsThreadAlive(t *testing.T) {
	bin := buildFakeAgent(t)
	ws := t.TempDir()
	scenario := writeScenario(t,
		`{"op":"text_delta","text":"Working..."}`,
		`{"op":"wait_interrupt","ms":10000}`,
		`{"op":"turn_separator"}`,
		`{"op":"text_delta","text":"Recovered on same session"}`,
	)

	adapter := NewFakeAdapter()
	sink := newRecordingSink()
	sess, err := adapter.Open(context.Background(), SessionConfig{
		ThreadID:     "t-int",
		Workspace:    ws,
		ProviderID:   "fake",
		ProviderName: "Fake Codex",
		Binary:       bin,
		Scenario:     scenario,
	}, sink)
	if err != nil {
		t.Fatal(err)
	}
	defer sess.Close()

	turnCtx, cancel := context.WithCancel(context.Background())
	errCh := make(chan error, 1)
	go func() {
		errCh <- sess.SendTurn(turnCtx, TurnInput{
			TurnID:   "turn-1",
			Prompt:   "long task",
			Settings: model.TurnSettings{Mode: "auto"},
		})
	}()

	time.Sleep(150 * time.Millisecond)
	cancel()

	if err := <-errCh; err == nil {
		t.Fatal("expected cancellation error on interrupted turn")
	}

	if err := sess.SendTurn(context.Background(), TurnInput{
		TurnID:   "turn-2",
		Prompt:   "follow up",
		Settings: model.TurnSettings{Mode: "auto"},
	}); err != nil {
		t.Fatalf("follow-up turn failed after interrupt: %v", err)
	}
	sink.mu.Lock()
	joined := strings.Join(sink.deltas, "")
	sink.mu.Unlock()
	if !strings.Contains(joined, "Recovered on same session") {
		t.Fatalf("expected recovery text, got %q", joined)
	}
}

func TestPoolIdleTimeoutEvictsSession(t *testing.T) {
	bin := buildFakeAgent(t)
	ws := t.TempDir()
	pool := NewPool(80 * time.Millisecond)
	defer pool.Close()

	adapter := NewFakeAdapter()
	sink := newRecordingSink()
	sess, err := pool.Acquire(context.Background(), "t-pool", adapter, SessionConfig{
		ThreadID:   "t-pool",
		Workspace:  ws,
		ProviderID: "fake",
		Binary:     bin,
	}, sink)
	if err != nil {
		t.Fatal(err)
	}
	if sess == nil {
		t.Fatal("nil session")
	}
	pool.Release("t-pool", false)
	if pool.Get("t-pool") == nil {
		t.Fatal("expected session to stay pooled before idle timeout")
	}
	time.Sleep(180 * time.Millisecond)
	if pool.Get("t-pool") != nil {
		t.Fatal("expected idle session to be evicted")
	}
}

func TestFakeChatRewindAndFork(t *testing.T) {
	ctx := context.Background()
	cfg := SessionConfig{Binary: buildFakeAgent(t), Workspace: t.TempDir(), ThreadID: "chat", PermissionMode: "ask"}
	adapter := NewFakeAdapter()
	sess, err := adapter.Open(ctx, cfg, newRecordingSink())
	if err != nil {
		t.Fatal(err)
	}
	defer sess.Close()
	app := sess.(*codexAppSession)
	for _, id := range []string{"a", "b", "c"} {
		if err := app.SendTurn(ctx, TurnInput{TurnID: id, Prompt: id, Settings: model.TurnSettings{Mode: "ask"}}); err != nil {
			t.Fatal(err)
		}
	}
	fork, err := app.ForkChat(ctx, "b")
	if err != nil {
		t.Fatal(err)
	}
	if err := app.RewindChat(ctx, "b"); err != nil {
		t.Fatal(err)
	}
	if err := app.RewindChat(ctx, "b"); err == nil {
		t.Fatal("rewound missing turn")
	}
	cfg.RemoteID = fork
	branch, err := adapter.Open(ctx, cfg, newRecordingSink())
	if err != nil {
		t.Fatal(err)
	}
	defer branch.Close()
	var ids []string
	err = branch.(*codexAppSession).visitChatTurns(ctx, fork, func(id string) bool { ids = append(ids, id); return false })
	if err != nil || !slices.Equal(ids, []string{"turn-2", "turn-1"}) {
		t.Fatal(ids, err)
	}
}

func TestCodexMCPElicitationApprovalAndSessionScope(t *testing.T) {
	for _, tc := range []struct {
		name       string
		action     string
		wantAction string
		wantMeta   string
	}{
		{"allow", "allow", "accept", "null"},
		{"always", "always", "accept", `{"persist":"session"}`},
		{"deny", "deny", "cancel", `{"codex_approval_cancellation_reason":"user"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			writer := &approvalBuffer{}
			sink := newRecordingSink()
			session := &codexAppSession{
				cfg:          SessionConfig{ThreadID: "th-1"},
				sink:         sink,
				stdin:        writer,
				activeTurnID: "turn-1",
				approvals:    map[string]pendingApproval{},
			}
			session.handleServerRequest(rpcEnvelope{
				ID:     json.RawMessage(`7`),
				Method: "mcpServer/elicitation/request",
				Params: json.RawMessage(`{"serverName":"github","message":"Allow create_issue?","mode":"form","requestedSchema":{"type":"object","properties":{}},"_meta":{"codex_approval_kind":"mcp_tool_call","persist":["session"],"tool_name":"create_issue","tool_params":{"title":"Bug"}}}`),
			})
			if len(sink.approvals) != 1 {
				t.Fatalf("approvals=%d, want 1", len(sink.approvals))
			}
			got := sink.approvals[0]
			if got.Summary != "Allow create_issue?" || got.Tool != "create_issue" || !slices.Equal(got.Options, []string{"allow", "always", "deny"}) {
				t.Fatalf("unexpected approval: %+v", got)
			}
			if err := session.RespondApproval(got.ID, Decision{Action: tc.action}); err != nil {
				t.Fatal(err)
			}
			var resp struct {
				Result struct {
					Action  string          `json:"action"`
					Content json.RawMessage `json:"content"`
					Meta    json.RawMessage `json:"_meta"`
				} `json:"result"`
			}
			if err := json.Unmarshal(writer.Bytes(), &resp); err != nil {
				t.Fatal(err)
			}
			if resp.Result.Action != tc.wantAction || string(resp.Result.Meta) != tc.wantMeta {
				t.Fatalf("got action=%q meta=%s, want action=%q meta=%s", resp.Result.Action, resp.Result.Meta, tc.wantAction, tc.wantMeta)
			}
		})
	}

	writer := &approvalBuffer{}
	session := &codexAppSession{
		stdin: writer,
		approvals: map[string]pendingApproval{
			"cmd":  {rpcID: json.RawMessage(`2`), method: "item/commandExecution/requestApproval"},
			"perm": {rpcID: json.RawMessage(`3`), method: "item/permissions/requestApproval", permissions: json.RawMessage(`{"network":{"enabled":true}}`)},
		},
	}
	if err := session.RespondApproval("cmd", Decision{Action: "always"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(writer.String(), `"decision":"acceptForSession"`) {
		t.Fatalf("expected acceptForSession, got %s", writer.String())
	}
	writer.Reset()
	if err := session.RespondApproval("perm", Decision{Action: "always"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(writer.String(), `"scope":"session"`) {
		t.Fatalf("expected session scope, got %s", writer.String())
	}
}
