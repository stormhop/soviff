package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	acp "github.com/coder/acp-go-sdk"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func replayACP(t *testing.T, s *acpSession, name, workspace string) {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", "acp", name+".jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	scanner := bufio.NewScanner(bytes.NewReader(bytes.ReplaceAll(data, []byte("/fixture/repo"), []byte(filepath.ToSlash(workspace)))))
	scanner.Buffer(make([]byte, 1<<20), 1<<20)
	for scanner.Scan() {
		var n acp.SessionNotification
		if err := json.Unmarshal(scanner.Bytes(), &n); err != nil {
			t.Fatal(err)
		}
		if err := s.SessionUpdate(context.Background(), n); err != nil {
			t.Fatal(err)
		}
	}
}

func TestACPAgentMessageRendersAllContentBlocks(t *testing.T) {
	label := "design.pdf"
	mime := "application/pdf"
	blocks := []struct {
		content acp.ContentBlock
		want    string
	}{
		{acp.ResourceLinkBlock(label, "file:///tmp/design.pdf"), "[design.pdf](<file:///tmp/design.pdf>)"},
		{acp.ResourceLinkBlock("docs", "https://example.com/a b"), "[docs](<https://example.com/a%20b>)"},
		{acp.ResourceLinkBlock("a [b]", "file:///tmp/a b.txt#L2-L3"), `[a \[b\]](<file:///tmp/a%20b.txt#L2-L3>)`},
		{acp.ResourceLinkBlock("shared", "file://host/a"), "shared (`file://host/a`)"},
		{acp.ResourceLinkBlock("private", "custom://secret"), "private (`custom://secret`)"},
		{acp.ResourceBlock(acp.EmbeddedResourceResource{TextResourceContents: &acp.TextResourceContents{Uri: "file:///tmp/readme.md", Text: "# Embedded"}}), "# Embedded"},
		{acp.ResourceBlock(acp.EmbeddedResourceResource{BlobResourceContents: &acp.BlobResourceContents{Uri: "file:///tmp/design.pdf", MimeType: &mime, Blob: "c2VjcmV0"}}), "`application/pdf`"},
		{acp.ContentBlock{Image: &acp.ContentBlockImage{MimeType: "image/png", Data: "c2VjcmV0"}}, "`image/png`"},
		{acp.ContentBlock{Audio: &acp.ContentBlockAudio{MimeType: "audio/wav", Data: "c2VjcmV0"}}, "`audio/wav`"},
	}
	for _, test := range blocks {
		if got := acpMessageContentText(test.content); got != test.want {
			t.Errorf("content text = %q, want %q", got, test.want)
		}
	}

	sink := newRecordingSink()
	s := &acpSession{id: "s", turn: "turn", sink: sink}
	for _, content := range []acp.ContentBlock{acp.TextBlock("start "), blocks[0].content, acp.TextBlock(" end")} {
		if err := s.SessionUpdate(context.Background(), acp.SessionNotification{SessionId: "s", Update: acp.SessionUpdate{AgentMessageChunk: &acp.SessionUpdateAgentMessageChunk{Content: content}}}); err != nil {
			t.Fatal(err)
		}
	}
	s.finishText()
	if got := s.answer.String(); got != "start [design.pdf](<file:///tmp/design.pdf>) end" {
		t.Fatalf("joined answer = %q", got)
	}
}

func TestACPInlineImageAttachmentValidatesTypeAndSize(t *testing.T) {
	valid := base64.StdEncoding.EncodeToString([]byte{137, 80, 78, 71, 13, 10, 26, 10})
	if got := inlineImageAttachment(valid, "image/png"); got == nil || got.Kind != "image" || got.Content != valid {
		t.Fatalf("valid PNG attachment = %+v", got)
	}
	for _, tc := range []struct{ data, mime string }{{valid, "image/svg+xml"}, {base64.StdEncoding.EncodeToString([]byte("not an image")), "image/png"}, {strings.Repeat("A", 14<<20), "image/png"}} {
		if got := inlineImageAttachment(tc.data, tc.mime); got != nil {
			t.Fatalf("accepted invalid image %s", tc.mime)
		}
	}

}

func TestRecordedAntigravityToolsUseTypedFeedItems(t *testing.T) {
	ws := t.TempDir()
	sink := newRecordingSink()
	s := &acpSession{id: "s", turn: "turn-1", sink: sink, tools: map[acp.ToolCallId]*acpTool{}, cfg: SessionConfig{ProviderName: "Antigravity", Workspace: ws}}
	replayACP(t, s, "antigravity-tools", ws)

	sink.mu.Lock()
	defer sink.mu.Unlock()
	var kinds []string
	for _, it := range sink.completed {
		kinds = append(kinds, string(it.Kind))
		if it.TurnID != "turn-1" {
			t.Fatalf("item outside the turn: %+v", it)
		}
	}
	want := "read,command,command,file_change,file_change,web,plan,mcp_tool,plan"
	if strings.Join(kinds, ",") != want {
		t.Fatalf("kinds = %s, want %s", strings.Join(kinds, ","), want)
	}
	if len(sink.started) != 8 {
		t.Fatalf("expected one started item per card, got %d", len(sink.started))
	}

	var read model.ReadPayload
	_ = json.Unmarshal(sink.completed[0].Payload, &read)
	if read.Path != "README.md" || !strings.Contains(read.Output, "# Probe") {
		t.Fatalf("read = %+v", read)
	}

	var grep model.CommandPayload
	_ = json.Unmarshal(sink.completed[1].Payload, &grep)
	if grep.Command != "grep -rn 'hello' ." || grep.ExitCode == nil || *grep.ExitCode != 0 || grep.Output != "./main.go:4:\tprintln(\"hello\")" || grep.Cwd != ws {
		t.Fatalf("grep = %+v", grep)
	}
	var ls model.CommandPayload
	_ = json.Unmarshal(sink.completed[2].Payload, &ls)
	if !strings.HasPrefix(ls.Output, "total 16\n") || strings.Contains(ls.Output, "\r") {
		t.Fatalf("ls output = %q", ls.Output)
	}

	var edit, create model.FileChangePayload
	_ = json.Unmarshal(sink.completed[3].Payload, &edit)
	_ = json.Unmarshal(sink.completed[4].Payload, &create)
	if len(edit.Changes) != 1 || edit.Changes[0].Path != "main.go" || edit.Changes[0].Kind != "edit" || edit.Changes[0].Added != 1 || edit.Changes[0].Deleted != 1 {
		t.Fatalf("edit = %+v", edit)
	}
	if len(create.Changes) != 1 || create.Changes[0].Path != "notes.txt" || create.Changes[0].Kind != "add" || create.Changes[0].Added != 1 {
		t.Fatalf("create = %+v", create)
	}

	var web model.WebPayload
	_ = json.Unmarshal(sink.completed[5].Payload, &web)
	if web.Query != "example domain iana" {
		t.Fatalf("web = %+v", web)
	}

	first, last := sink.completed[6], sink.completed[8]
	if first.ID != last.ID {
		t.Fatalf("plan updates created two cards: %s %s", first.ID, last.ID)
	}
	var plan model.PlanPayload
	_ = json.Unmarshal(first.Payload, &plan)
	if len(plan.Steps) != 2 || plan.Steps[0].Status != "in_progress" || plan.Steps[1].Status != "pending" || plan.Steps[0].Text != "Read README" {
		t.Fatalf("first plan = %+v", plan)
	}
	_ = json.Unmarshal(last.Payload, &plan)
	if plan.Steps[0].Status != "completed" || plan.Steps[1].Status != "completed" {
		t.Fatalf("final plan = %+v", plan)
	}

	var tool model.MCPToolPayload
	_ = json.Unmarshal(sink.completed[7].Payload, &tool)
	if tool.Server != "Antigravity" || tool.Tool != "invoke_subagent" || !strings.Contains(tool.Input, "README Reader") {
		t.Fatalf("tool = %+v", tool)
	}
}

func TestACPStandardPlanUpdateIsOnePlanCard(t *testing.T) {
	sink := newRecordingSink()
	s := &acpSession{id: "s", turn: "turn-1", sink: sink, tools: map[acp.ToolCallId]*acpTool{}}
	for _, status := range []acp.PlanEntryStatus{acp.PlanEntryStatusInProgress, acp.PlanEntryStatusCompleted} {
		update := acp.SessionUpdate{Plan: &acp.SessionUpdatePlan{Entries: []acp.PlanEntry{{Content: "Fix bug", Status: status}}}}
		if err := s.SessionUpdate(context.Background(), acp.SessionNotification{SessionId: "s", Update: update}); err != nil {
			t.Fatal(err)
		}
	}
	sink.mu.Lock()
	defer sink.mu.Unlock()
	if len(sink.started) != 1 || len(sink.completed) != 2 || sink.completed[0].ID != sink.completed[1].ID {
		t.Fatalf("started=%d completed=%+v", len(sink.started), sink.completed)
	}
	var plan model.PlanPayload
	_ = json.Unmarshal(sink.completed[1].Payload, &plan)
	if plan.Steps[0].Status != "completed" {
		t.Fatalf("plan = %+v", plan)
	}
}

func TestACPFailedPlanUpdateIsSeparateFromSuccessfulPlan(t *testing.T) {
	sink := newRecordingSink()
	s := &acpSession{id: "s", turn: "turn-1", sink: sink, tools: map[acp.ToolCallId]*acpTool{}}
	s.emitPlan(model.Item{Kind: model.ItemPlan, Payload: rawJSON(model.PlanPayload{Steps: []model.PlanStep{{Text: "Keep", Status: "completed"}}})})
	callID := acp.ToolCallId("failed-plan")
	s.tools[callID] = &acpTool{item: model.Item{ID: "rejected", TurnID: s.turn}, name: "update_steps", input: rawJSON(map[string]any{"steps": []any{map[string]any{"title": "Uncommitted", "status": "completed"}}}), output: rawJSON("Plan update rejected")}
	s.updateTool(acp.ToolCallUpdate{ToolCallId: callID, Status: acp.PatchSet(acp.ToolCallStatusFailed)})
	if len(sink.completed) != 2 || sink.completed[1].ID != "rejected" || sink.completed[1].TurnID != s.turn || sink.completed[0].ID == sink.completed[1].ID || sink.completed[0].Status != model.ItemCompleted || sink.completed[1].Status != model.ItemFailed {
		t.Fatalf("unexpected plan updates: %+v", sink.completed)
	}
	var previous, failure model.PlanPayload
	_ = json.Unmarshal(sink.completed[0].Payload, &previous)
	_ = json.Unmarshal(sink.completed[1].Payload, &failure)
	if previous.Steps[0].Text != "Keep" || failure.Error != "Plan update rejected" {
		t.Fatalf("previous=%+v failure=%+v", previous, failure)
	}
}

func TestACPWarningWithMultipleLinesStreamsImmediately(t *testing.T) {
	sink := newRecordingSink()
	s := &acpSession{sink: sink, tools: map[acp.ToolCallId]*acpTool{}}
	s.chunk(model.ItemAssistantMessage, "⚠ Important detail.\n")
	s.chunk(model.ItemAssistantMessage, "Second line.")
	if len(sink.started) != 1 || strings.Join(sink.deltas, "") != "⚠ Important detail.\nSecond line." {
		t.Fatalf("multiline warning was held: started=%d deltas=%q", len(sink.started), sink.deltas)
	}
}

func TestACPCommandPermissionLooksLikeCommandApproval(t *testing.T) {
	ws := t.TempDir()
	sink := newRecordingSink()
	s := &acpSession{
		cfg:         SessionConfig{ThreadID: "th-1", Workspace: ws, ProviderName: "Antigravity"},
		sink:        sink,
		id:          "s",
		turn:        "turn-1",
		turnDone:    make(chan struct{}),
		permissions: map[string]chan string{},
		tools:       map[acp.ToolCallId]*acpTool{},
	}
	input := json.RawMessage(`{"CommandLine":"ls -la","WaitMsBeforeAsync":5000,"toolSummary":"List files in folder"}`)
	start := acp.SessionUpdate{ToolCall: &acp.SessionUpdateToolCall{ToolCallId: "c1", Kind: acp.ToolKindExecute, Title: "ls -la", RawInput: input, Status: acp.ToolCallStatusInProgress}}
	if err := s.SessionUpdate(context.Background(), acp.SessionNotification{SessionId: "s", Update: start}); err != nil {
		t.Fatal(err)
	}
	done := make(chan acp.RequestPermissionResponse, 1)
	go func() {
		res, _ := s.RequestPermission(context.Background(), acp.RequestPermissionRequest{
			SessionId: "s",
			ToolCall:  acp.ToolCallUpdate{ToolCallId: "c1", Kind: acp.PatchSet(acp.ToolKindExecute), Title: acp.PatchSet("ls -la"), RawInput: acp.PatchSet(input)},
			Options:   []acp.PermissionOption{{OptionId: "allow", Kind: "allow_once", Name: "Allow"}, {OptionId: "deny", Kind: "reject_once", Name: "Deny"}},
		})
		done <- res
	}()
	got := <-sink.approvalCh
	sink.mu.Lock()
	itemID := sink.started[0].ID
	sink.mu.Unlock()
	if got.Kind != "command" || got.Command != "ls -la" || got.Description != "List files in folder" || got.ItemID != itemID {
		t.Fatalf("approval = %+v", got)
	}
	if err := s.RespondApproval(got.ID, Decision{Action: "allow"}); err != nil {
		t.Fatal(err)
	}
	if res := <-done; res.Outcome.Selected == nil || res.Outcome.Selected.OptionId != "allow" {
		t.Fatalf("outcome = %+v", res.Outcome)
	}
}

func TestACPCommandOutputStripsAgentPreamble(t *testing.T) {
	out, code := acpCommandOutput("Duration: 25s\nCommand exited with code 2.\n\nCommand output:\nboom\r\n", json.RawMessage(`{"exit_code":2}`))
	if out != "boom" || code == nil || *code != 2 {
		t.Fatalf("out=%q code=%v", out, code)
	}
	out, code = acpCommandOutput("plain output\n", nil)
	if out != "plain output" || code != nil {
		t.Fatalf("out=%q code=%v", out, code)
	}
}

func TestBuildFileDiffShowsOnlyChangedLinesWithContext(t *testing.T) {
	oldText := "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\n"
	newText := "a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\nn\n"
	diff, added, deleted := buildFileDiff(oldText, newText)
	want := "@@ -1,5 +1,5 @@\n a\n-b\n+B\n c\n d\n e\n@@ -11,3 +11,4 @@\n k\n l\n m\n+n"
	if diff != want || added != 2 || deleted != 1 {
		t.Fatalf("diff=%q added=%d deleted=%d", diff, added, deleted)
	}
	diff, added, deleted = buildFileDiff("", "ok")
	if diff != "@@ -0,0 +1,1 @@\n+ok" || added != 1 || deleted != 0 {
		t.Fatalf("new file diff=%q added=%d deleted=%d", diff, added, deleted)
	}
	if diff, _, _ := buildFileDiff("same\n", "same\n"); diff != "" {
		t.Fatalf("unchanged diff = %q", diff)
	}
}

func TestACPToolKeepsItsKindOnceShown(t *testing.T) {
	sink := newRecordingSink()
	s := &acpSession{id: "s", turn: "turn-1", sink: sink, tools: map[acp.ToolCallId]*acpTool{}, cfg: SessionConfig{ProviderName: "Agent"}}
	start := acp.SessionUpdate{ToolCall: &acp.SessionUpdateToolCall{ToolCallId: "c1", Kind: acp.ToolKindOther, Title: "Thinking", Status: acp.ToolCallStatusInProgress}}
	_ = s.SessionUpdate(context.Background(), acp.SessionNotification{SessionId: "s", Update: start})
	done := acp.SessionUpdate{ToolCallUpdate: &acp.SessionToolCallUpdate{ToolCallId: "c1", Kind: acp.PatchSet(acp.ToolKindExecute), RawInput: acp.PatchSet(json.RawMessage(`{"command":"ls"}`)), Status: acp.PatchSet(acp.ToolCallStatusCompleted)}}
	_ = s.SessionUpdate(context.Background(), acp.SessionNotification{SessionId: "s", Update: done})
	sink.mu.Lock()
	defer sink.mu.Unlock()
	if sink.started[0].Kind != model.ItemMCPTool || sink.completed[0].Kind != model.ItemMCPTool || sink.completed[0].ID != sink.started[0].ID {
		t.Fatalf("started=%+v completed=%+v", sink.started, sink.completed)
	}
}

func TestACPImageBetweenTextChunks(t *testing.T) {
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII="
	mime := "image/png"
	for _, image := range []acp.ContentBlock{
		{Image: &acp.ContentBlockImage{MimeType: mime, Data: png}},
		acp.ResourceBlock(acp.EmbeddedResourceResource{BlobResourceContents: &acp.BlobResourceContents{MimeType: &mime, Blob: png}}),
	} {
		sink := newRecordingSink()
		s := &acpSession{id: "s", turn: "turn", sink: sink}
		for _, content := range []acp.ContentBlock{acp.TextBlock("Before"), image, acp.TextBlock("After")} {
			err := s.SessionUpdate(t.Context(), acp.SessionNotification{SessionId: "s", Update: acp.SessionUpdate{AgentMessageChunk: &acp.SessionUpdateAgentMessageChunk{Content: content}}})
			if err != nil {
				t.Fatal(err)
			}
		}
		s.finishText()
		var payload model.MessagePayload
		if len(sink.completed) != 3 || json.Unmarshal(sink.completed[1].Payload, &payload) != nil || len(payload.Attachments) != 1 || payload.Attachments[0].Content != png || s.answer.String() != "BeforeAfter" {
			t.Fatalf("unexpected image sequence: %+v", sink.completed)
		}
	}
}
