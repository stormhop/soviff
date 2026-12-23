package api

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func claudeScriptHarness(t *testing.T, script string) (*Harness, string) {
	t.Helper()
	d := repo(t)
	bin := filepath.Join(t.TempDir(), "claude")
	bin = testcli.Script(t, bin, script)
	h := NewHarness(&Store{Dir: t.TempDir()})
	trustTestProject(t, h, d)
	t.Cleanup(h.Close)
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "claude", Name: "Claude", Kind: "claude", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	return h, d
}

func waitFor(t *testing.T, what string, check func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if check() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func assistantTexts(items []model.Item, turnID string) []string {
	var out []string
	for _, it := range items {
		if it.Kind != model.ItemAssistantMessage || (turnID != "" && it.TurnID != turnID) {
			continue
		}
		var p model.MessagePayload
		if json.Unmarshal(it.Payload, &p) == nil {
			out = append(out, p.Text)
		}
	}
	return out
}

const claudeUUIDShell = `uuid=$(printf '%s' "$frame" | sed -n 's/.*"uuid":"\([^"]*\)".*/\1/p')`

func TestClaudeBackgroundCommandContinuesInItsOwnTurn(t *testing.T) {
	outputDir := t.TempDir()
	outputFile := filepath.Join(outputDir, "task.log")
	if err := os.WriteFile(outputFile, []byte("build ok\n"), 0600); err != nil {
		t.Fatal(err)
	}
	script := `#!/bin/sh
n=0
while IFS= read -r frame; do
  ` + claudeUUIDShell + `
  n=$((n+1))
  if [ "$n" = 1 ]; then
    printf '%s\n' '{"type":"system","subtype":"init","session_id":"remote-bg"}'
    printf '%s\n' '{"type":"system","subtype":"task_started","task_id":"task-1","tool_use_id":"bash-1","task_type":"local_bash","is_backgrounded":true,"session_id":"remote-bg"}'
    printf '%s\n' '{"type":"assistant","session_id":"remote-bg","message":{"id":"m1","content":[{"type":"text","text":"Started the build"},{"type":"tool_use","id":"bash-1","name":"Bash","input":{"command":"make build","run_in_background":true}}]}}'
    printf '%s\n' '{"type":"user","session_id":"remote-bg","message":{"content":[{"type":"tool_result","tool_use_id":"bash-1","content":"Command running in background with ID: task-1"}]}}'
    printf '{"type":"result","result":"Started the build","is_error":false,"session_id":"remote-bg","user_message_uuid":"%s","user_message_uuids":["%s"]}\n' "$uuid" "$uuid"
    sleep 1
    printf '{"type":"system","subtype":"task_notification","task_id":"task-1","tool_use_id":"bash-1","status":"completed","output_file":"%s","summary":"done","session_id":"remote-bg"}\n' "` + filepath.ToSlash(outputFile) + `"
    printf '%s\n' '{"type":"assistant","session_id":"remote-bg","message":{"id":"m2","content":[{"type":"text","text":"The build finished"}]}}'
    printf '%s\n' '{"type":"result","result":"The build finished","is_error":false,"session_id":"remote-bg"}'
  else
    printf '%s\n' '{"type":"assistant","session_id":"remote-bg","message":{"id":"m3","content":[{"type":"text","text":"Second answer"}]}}'
    printf '{"type":"result","result":"Second answer","is_error":false,"session_id":"remote-bg","user_message_uuid":"%s","user_message_uuids":["%s"]}\n' "$uuid" "$uuid"
  fi
done
`
	h, d := claudeScriptHarness(t, script)
	s, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "claude", Prompt: "build it"})
	if err != nil {
		t.Fatal(err)
	}
	first := waitThread(t, h, s.Thread.ID)
	if first.Thread.Status != model.ThreadCompleted {
		t.Fatalf("first turn: %+v", first.Thread)
	}
	firstTurn := first.Turns[0].ID
	if texts := assistantTexts(first.Items, firstTurn); len(texts) != 1 || texts[0] != "Started the build" {
		t.Fatalf("first turn answers: %q", texts)
	}
	var snap ThreadSnapshot
	waitFor(t, "background turn", func() bool {
		snap, err = h.GetThread(s.Thread.ID)
		return err == nil && len(snap.Turns) == 2 && snap.Thread.Status == model.ThreadCompleted
	})
	var command model.CommandPayload
	var commandItem model.Item
	for _, it := range snap.Items {
		if it.Kind == model.ItemCommand {
			commandItem = it
			_ = json.Unmarshal(it.Payload, &command)
		}
	}
	if commandItem.Status != model.ItemCompleted || commandItem.TurnID != firstTurn || !command.Background || !strings.Contains(command.Output, "build ok") || command.TaskID != "task-1" {
		t.Fatalf("background command: %+v %+v", commandItem, command)
	}
	bgTurn := snap.Turns[1].ID
	if texts := assistantTexts(snap.Items, bgTurn); len(texts) != 1 || texts[0] != "The build finished" {
		t.Fatalf("background answers: %q", texts)
	}
	foundNotice := false
	for _, it := range snap.Items {
		if it.TurnID == bgTurn && it.Kind == model.ItemStatusNotice {
			var st model.StatusPayload
			_ = json.Unmarshal(it.Payload, &st)
			foundNotice = st.Kind == "background"
		}
	}
	if !foundNotice {
		t.Fatal("background turn has no notice")
	}
	if _, err := h.SendThread(ThreadSendRequest{Repo: d, ID: s.Thread.ID, Prompt: "next"}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "third turn", func() bool {
		snap, err = h.GetThread(s.Thread.ID)
		return err == nil && len(snap.Turns) == 3 && snap.Thread.Status == model.ThreadCompleted
	})
	if texts := assistantTexts(snap.Items, snap.Turns[2].ID); len(texts) != 1 || texts[0] != "Second answer" {
		t.Fatalf("third turn answers: %q", texts)
	}
}

func TestClaudeLateFramesDoNotEndTheNextTurn(t *testing.T) {
	script := `#!/bin/sh
n=0
while IFS= read -r frame; do
  ` + claudeUUIDShell + `
  n=$((n+1))
  if [ "$n" = 1 ]; then
    printf '{"type":"result","result":"One","is_error":false,"session_id":"remote-late","user_message_uuid":"%s","user_message_uuids":["%s"]}\n' "$uuid" "$uuid"
    printf '%s\n' '{"type":"result","result":"stale","is_error":false,"session_id":"remote-late"}'
  else
    sleep 0.3
    printf '%s\n' '{"type":"assistant","session_id":"remote-late","message":{"id":"m2","content":[{"type":"text","text":"Two"}]}}'
    printf '{"type":"result","result":"Two","is_error":false,"session_id":"remote-late","user_message_uuid":"%s","user_message_uuids":["%s"]}\n' "$uuid" "$uuid"
  fi
done
`
	h, d := claudeScriptHarness(t, script)
	s, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "claude", Prompt: "one"})
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, h, s.Thread.ID)
	time.Sleep(200 * time.Millisecond)
	if _, err := h.SendThread(ThreadSendRequest{Repo: d, ID: s.Thread.ID, Prompt: "two"}); err != nil {
		t.Fatal(err)
	}
	snap := waitThread(t, h, s.Thread.ID)
	last := snap.Turns[len(snap.Turns)-1].ID
	if texts := assistantTexts(snap.Items, last); len(texts) != 1 || texts[0] != "Two" {
		t.Fatalf("second turn ended early or got stale text: %q (turns %d)", texts, len(snap.Turns))
	}
}

func TestClaudeSubagentStepsAreRecorded(t *testing.T) {
	script := `#!/bin/sh
while IFS= read -r frame; do
  ` + claudeUUIDShell + `
  printf '%s\n' '{"type":"assistant","session_id":"remote-sub","message":{"id":"m1","content":[{"type":"tool_use","id":"agent-1","name":"Agent","input":{"description":"Explore code","prompt":"Find the handler","subagent_type":"Explore"}}]}}'
  printf '%s\n' '{"type":"system","subtype":"task_started","task_id":"t-a","tool_use_id":"agent-1","task_type":"local_agent","is_backgrounded":false,"session_id":"remote-sub"}'
  printf '%s\n' '{"type":"assistant","parent_tool_use_id":"agent-1","session_id":"remote-sub","message":{"id":"s1","content":[{"type":"text","text":"Looking around"},{"type":"tool_use","id":"read-1","name":"Read","input":{"file_path":"README.md"}}],"usage":{"input_tokens":10,"output_tokens":5}}}'
  printf '%s\n' '{"type":"user","parent_tool_use_id":"agent-1","session_id":"remote-sub","message":{"content":[{"type":"tool_result","tool_use_id":"read-1","content":"hello"}]}}'
  printf '%s\n' '{"type":"system","subtype":"task_progress","task_id":"t-a","tool_use_id":"agent-1","usage":{"total_tokens":1234,"tool_uses":1,"duration_ms":50},"last_tool_name":"Read","session_id":"remote-sub"}'
  sleep 0.4
  printf '%s\n' '{"type":"user","session_id":"remote-sub","message":{"content":[{"type":"tool_result","tool_use_id":"agent-1","content":"Found it in main.go"}]}}'
  printf '{"type":"result","result":"Done","is_error":false,"session_id":"remote-sub","user_message_uuid":"%s","user_message_uuids":["%s"]}\n' "$uuid" "$uuid"
done
`
	h, d := claudeScriptHarness(t, script)
	s, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: "claude", Prompt: "explore"})
	if err != nil {
		t.Fatal(err)
	}
	var live model.SubagentPayload
	waitFor(t, "live subagent steps", func() bool {
		snap, err := h.GetThread(s.Thread.ID)
		if err != nil {
			return false
		}
		for _, it := range snap.Items {
			if it.Kind == model.ItemSubagent && it.Status == model.ItemInProgress {
				_ = json.Unmarshal(it.Payload, &live)
				return len(live.Steps) == 2
			}
		}
		return false
	})
	if live.Steps[0].Kind != "message" || live.Steps[1].Kind != "read" || live.Steps[1].Title != "README.md" || live.Steps[1].Status != "completed" || live.TokenCount != 1234 {
		t.Fatalf("live payload: %+v", live)
	}
	snap := waitThread(t, h, s.Thread.ID)
	var done model.SubagentPayload
	for _, it := range snap.Items {
		if it.Kind == model.ItemSubagent {
			if it.Status != model.ItemCompleted {
				t.Fatalf("subagent status %s", it.Status)
			}
			_ = json.Unmarshal(it.Payload, &done)
		}
	}
	if done.Result != "Found it in main.go" || done.Status != "completed" || len(done.Steps) != 2 || done.AgentType != "Explore" {
		t.Fatalf("final payload: %+v", done)
	}
}
