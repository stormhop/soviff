package api

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/agentsessions"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestAgentSessionsListAndImport(t *testing.T) {
	home := t.TempDir()
	testcli.SetHome(t, home)
	r := repo(t)
	other := t.TempDir()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	req := Request{}
	req.Path = r
	result, err := a.workspaceRoute("project/add", req)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := h.workspaceList(result.(model.Project).ID)
	if err != nil {
		t.Fatal(err)
	}
	row := func(ts, typ, payload string) string {
		return `{"timestamp":"` + ts + `","type":"` + typ + `","payload":` + payload + `}`
	}
	transcript := func(name, id, cwd, prompt string) string {
		path := filepath.Join(home, ".codex", "sessions", "2026", "12", "04", name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		body := strings.Join([]string{
			row("2026-12-04T10:00:00Z", "session_meta", `{"id":"`+id+`","cwd":`+strconv.Quote(cwd)+`,"timestamp":"2026-12-04T10:00:00Z"}`),
			row("2026-12-04T10:00:01Z", "response_item", `{"type":"message","role":"user","content":[{"type":"input_text","text":"`+prompt+`"}]}`),
			row("2026-12-04T10:00:02Z", "response_item", `{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done: `+prompt+`"}]}`),
		}, "\n")
		if err := os.WriteFile(path, []byte(body+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	inside := transcript("a.jsonl", "cx-in", r, "Fix the parser")
	linkedPath := filepath.Join(t.TempDir(), "linked-worktree")
	if out, err := exec.Command("git", "-C", r, "worktree", "add", "-b", "history-linked", linkedPath).CombinedOutput(); err != nil {
		t.Fatal(string(out), err)
	}
	linked := model.Workspace{ID: "linked-worktree", ProjectID: ws[0].ProjectID, Kind: "worktree", Path: linkedPath, DisplayName: "Linked worktree"}
	if err := h.DB().InsertWorkspace(linked); err != nil {
		t.Fatal(err)
	}
	linkedTranscript := transcript("linked.jsonl", "cx-linked", linkedPath, "Worktree task")
	unregisteredLinkedPath := filepath.Join(r, "unregistered-linked")
	if out, err := exec.Command("git", "-C", r, "worktree", "add", "-b", "history-unregistered", unregisteredLinkedPath).CombinedOutput(); err != nil {
		t.Fatal(string(out), err)
	}
	transcript("unregistered-linked.jsonl", "cx-unregistered-linked", unregisteredLinkedPath, "Unregistered worktree task")
	transcript("b.jsonl", "cx-out", other, "Elsewhere")
	ctx := context.Background()
	list, err := a.agentSessions(ctx, ws[0], "workspace", "")
	if err != nil || len(list) != 1 || list[0].ID != "cx-in" {
		t.Fatalf("workspace scope %+v %v", list, err)
	}
	all, err := a.agentSessions(ctx, ws[0], "all", "elsewhere")
	if err != nil || len(all) != 1 || all[0].ID != "cx-out" {
		t.Fatalf("all scope %+v %v", all, err)
	}
	projectSessions, err := a.agentSessions(ctx, ws[0], "project", "worktree task")
	if err != nil || len(projectSessions) != 1 || projectSessions[0].WorkspaceID != linked.ID {
		t.Fatalf("linked worktree target %+v %v", projectSessions, err)
	}
	if rows, err := a.agentSessions(ctx, ws[0], "workspace", "cx-unregistered-linked"); err != nil || len(rows) != 0 {
		t.Fatalf("unregistered nested worktree leaked into main workspace %+v %v", rows, err)
	}
	if rows, err := a.agentSessions(ctx, ws[0], "project", "cx-unregistered-linked"); err != nil || len(rows) != 0 {
		t.Fatalf("unregistered nested worktree leaked into project scope %+v %v", rows, err)
	}
	allLinked, err := a.agentSessions(ctx, ws[0], "all", "cx-unregistered-linked")
	if err != nil || len(allLinked) != 1 || allLinked[0].WorkspaceID != "" {
		t.Fatalf("unregistered linked worktree target %+v %v", allLinked, err)
	}
	if _, err = a.importAgentSession(ws[0], filepath.Join(home, "nope.jsonl"), false); err == nil {
		t.Fatal("imported a file outside the session stores")
	}
	raceTranscript := transcript("race.jsonl", "cx-race", r, "Concurrent import")
	start := make(chan struct{})
	results := make(chan ThreadSnapshot, 8)
	errorsOut := make(chan error, 8)
	var imports sync.WaitGroup
	for i := 0; i < cap(results); i++ {
		imports.Add(1)
		go func() {
			defer imports.Done()
			<-start
			result, importErr := a.importAgentSession(ws[0], raceTranscript, false)
			if importErr != nil {
				errorsOut <- importErr
				return
			}
			results <- result
		}()
	}
	close(start)
	imports.Wait()
	close(results)
	close(errorsOut)
	var raceID string
	for importErr := range errorsOut {
		t.Fatal(importErr)
	}
	for result := range results {
		if raceID != "" && result.Thread.ID != raceID {
			t.Fatalf("concurrent import created another chat: %s != %s", result.Thread.ID, raceID)
		}
		raceID = result.Thread.ID
	}
	if raceID == "" {
		t.Fatal("concurrent imports returned no chat")
	}
	snap, err := a.importAgentSession(ws[0], inside, false)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(snap.Thread.Provider, "codex") || snap.Thread.WorkspaceID != ws[0].ID || len(snap.Turns) != 1 || len(snap.Items) != 2 {
		t.Fatalf("imported chat %+v", snap)
	}
	linkedChat, err := a.importAgentSession(linked, linkedTranscript, false)
	if err != nil || linkedChat.Thread.WorkspaceID != linked.ID {
		t.Fatalf("linked worktree import %+v %v", linkedChat.Thread, err)
	}
	ownedElsewhere := transcript("owner-linked.jsonl", "cx-owner-linked", r, "Owner-linked task")
	if _, err := a.importAgentSession(linked, ownedElsewhere, false); err == nil {
		t.Fatal("silently imported into a different checkout")
	}
	ownedChat, err := a.importAgentSession(linked, ownedElsewhere, true)
	if err != nil || ownedChat.Thread.WorkspaceID != linked.ID {
		t.Fatalf("owner-linked import %+v %v", ownedChat.Thread, err)
	}
	if rows, err := a.agentSessions(ctx, ws[0], "workspace", "cx-owner-linked"); err != nil || len(rows) != 0 {
		t.Fatalf("linked chat appeared in cwd workspace %+v %v", rows, err)
	}
	allOwner, err := a.agentSessions(ctx, ws[0], "all", "cx-owner-linked")
	if err != nil || len(allOwner) != 1 || allOwner[0].ChatID != ownedChat.Thread.ID || allOwner[0].WorkspaceID != linked.ID {
		t.Fatalf("remote owner association %+v %v", allOwner, err)
	}
	stored, err := h.DB().GetThread(snap.Thread.ID)
	if err != nil || stored.Thread.RemoteID != "cx-in" {
		t.Fatalf("remote id %q %v", stored.Thread.RemoteID, err)
	}
	again, err := a.importAgentSession(ws[0], inside, false)
	if err != nil || again.Thread.ID != snap.Thread.ID {
		t.Fatalf("second import created another chat: %v %v", again.Thread.ID, err)
	}
	list, err = a.agentSessions(ctx, ws[0], "workspace", "parser")
	if err != nil || len(list) != 1 || list[0].ChatID != snap.Thread.ID {
		t.Fatalf("linked chat %+v %v", list, err)
	}
	var _ agentsessions.Session = list[0]
}
