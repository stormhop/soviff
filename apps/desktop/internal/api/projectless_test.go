package api

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func TestProjectlessChatLifecycle(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer func() { h.Close() }()
	a := &API{Store: st, Harness: h}
	calls := make(chan provider.SessionConfig, 4)
	run := func(_ context.Context, cfg provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
		calls <- cfg
		scriptReply(sink, in.TurnID, "Ответ с уникальным маркером ![chart](./chart.svg)")
		return nil
	}
	p := installScriptAgent(t, h, run)
	enableTestCheckpoints(t, h)
	if _, err := h.CreateThread(ThreadCreateRequest{}); err == nil {
		t.Fatal("missing workspace accepted")
	}
	for _, req := range []ThreadSendRequest{{Projectless: true, Repo: t.TempDir()}, {Projectless: true, Isolated: true}, {Projectless: true, WorkspaceID: "wrong"}, {Projectless: true, TeamID: "wrong"}, {Projectless: true, Provider: "missing"}} {
		req.Prompt = "invalid"
		if _, err := h.SendThread(req); err == nil {
			t.Fatalf("invalid request accepted: %+v", req)
		}
	}
	if list, err := h.ListThreads(ThreadsListRequest{}); err != nil || len(list.Threads) != 0 {
		t.Fatalf("failed send left a chat: %+v %v", list, err)
	}
	var sent ThreadSnapshot
	rec := postJSON(t, a, "thread/send", map[string]any{"projectless": true, "provider": p.ID, "prompt": "План презентации"})
	if err := json.Unmarshal(rec.Body.Bytes(), &sent); err != nil {
		t.Fatal(err)
	}
	id := sent.Thread.ID
	first := waitThread(t, h, id)
	if !first.Thread.IsProjectless() || first.Thread.Status != model.ThreadCompleted || len(first.Checkpoints) > 0 || len(first.Items) != 2 {
		t.Fatalf("unexpected first turn: %+v", first)
	}
	cfg := <-calls
	if cfg.Workspace != chatScratchDir(st.Dir, id) || cfg.ScratchDir != cfg.Workspace || cfg.ProjectRoot != "" || cfg.SessionEnvironment != nil {
		t.Fatalf("unexpected chat folder %q / %q / %q", cfg.Workspace, cfg.ScratchDir, cfg.ProjectRoot)
	}
	if err := os.WriteFile(filepath.Join(cfg.Workspace, "chart.svg"), []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`), 0600); err != nil {
		t.Fatal(err)
	}
	rec = postJSON(t, a, "fs/chat-image", map[string]any{"threadId": id, "id": first.Items[1].ID, "text": "./chart.svg"})
	var image chatImageData
	if err := json.Unmarshal(rec.Body.Bytes(), &image); err != nil || image.MimeType != "image/svg+xml" || image.Content == "" {
		t.Fatalf("scratch image: %s %v", rec.Body.String(), err)
	}
	if err := os.WriteFile(filepath.Join(cfg.Workspace, "plan.txt"), []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := h.RenameThread(id, "Черновик"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.ArchiveThread(id); err != nil {
		t.Fatal(err)
	}
	if hits, err := h.db.SearchChatsInScope("", "projectless", ""); err != nil || len(hits) != 0 {
		t.Fatalf("archive visible: %+v %v", hits, err)
	}
	if _, err := h.RestoreThread(id); err != nil {
		t.Fatal(err)
	}
	h.Close()
	h = NewHarness(st)
	installScriptAgent(t, h, run)
	h.gcChatScratch()
	if _, err := os.Stat(filepath.Join(cfg.Workspace, "plan.txt")); err != nil {
		t.Fatal(err)
	}
	if projects, err := h.db.Projects(); err != nil || len(projects) != 0 {
		t.Fatalf("unexpected projects %+v %v", projects, err)
	}
	if ws, err := h.db.Workspaces(""); err != nil || len(ws) != 0 {
		t.Fatalf("unexpected workspaces %+v %v", ws, err)
	}
	if _, err := h.SendThread(ThreadSendRequest{ID: id, Prompt: "Продолжай"}); err != nil {
		t.Fatal(err)
	}
	if snap := waitThread(t, h, id); len(snap.Turns) != 2 || snap.Thread.Title != "Черновик" {
		t.Fatalf("unexpected continued chat %+v", snap.Thread)
	}
	if next := <-calls; next.Workspace != cfg.Workspace {
		t.Fatal("chat lost its folder")
	}
	for _, term := range []string{"черновик", "презент", "уникальным"} {
		hits, err := h.db.SearchChatsInScope("", "projectless", term)
		if err != nil || len(hits) != 1 || hits[0].ID != id || (term != "черновик" && hits[0].Evidence == "") {
			t.Fatalf("missing %q: %+v %v", term, hits, err)
		}
	}
	if err := h.DeleteThread(id); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(cfg.Workspace); !os.IsNotExist(err) {
		t.Fatalf("scratch remained: %v", err)
	}
}

func TestContinueInProjectCopiesOnlySelectedFilesAndChat(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	a := &API{Store: st, Harness: h}
	prompts := make(chan string, 2)
	p := installScriptAgent(t, h, func(_ context.Context, cfg provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
		prompts <- in.Prompt
		scriptReply(sink, in.TurnID, "Source answer")
		return nil
	})
	sent, err := h.SendThread(ThreadSendRequest{Projectless: true, Provider: p.ID, Prompt: "Original conversation"})
	if err != nil {
		t.Fatal(err)
	}
	id := sent.Thread.ID
	waitThread(t, h, id)
	<-prompts
	source := chatScratchDir(st.Dir, id)
	dest := t.TempDir()
	var project model.Project
	if err = json.Unmarshal(postJSON(t, a, "project/add", map[string]any{"path": dest}).Body.Bytes(), &project); err != nil {
		t.Fatal(err)
	}
	ws, err := h.db.Workspaces(project.ID)
	if err != nil || len(ws) != 1 {
		t.Fatalf("workspace %+v %v", ws, err)
	}
	for _, name := range []string{"plan.txt", "conflict.txt", ".hidden", "other.md"} {
		if err = os.WriteFile(filepath.Join(source, name), []byte("from chat"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err = os.WriteFile(filepath.Join(dest, "conflict.txt"), []byte("unchanged"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.Symlink(filepath.Join(dest, "conflict.txt"), filepath.Join(source, "link")); err != nil {
		t.Fatal(err)
	}
	files, err := h.projectlessFiles(id)
	if err != nil || strings.Join(files, ",") != "conflict.txt,other.md,plan.txt" {
		t.Fatalf("files %q %v", files, err)
	}
	req := Request{ID: id, WorkspaceID: ws[0].ID}
	for _, invalid := range []string{"conflict.txt", "../outside", "link", ".hidden", "plan.txt"} {
		req.Paths = []string{"plan.txt", invalid}
		if _, err = h.continueInProject(req); err == nil {
			t.Fatalf("copied invalid file: %q", invalid)
		}
		if _, err = os.Stat(filepath.Join(dest, "plan.txt")); !os.IsNotExist(err) {
			t.Fatalf("partial transfer: %v", err)
		}
	}
	var copied Thread
	req.Paths = []string{"plan.txt"}
	if err = json.Unmarshal(postJSON(t, a, "chat/continue-in-project", map[string]any{"id": id, "workspaceId": ws[0].ID, "paths": req.Paths}).Body.Bytes(), &copied); err != nil {
		t.Fatal(err)
	}
	if copied.ID == id || copied.WorkspaceID != ws[0].ID || copied.Repo != project.Path {
		t.Fatalf("invalid destination %+v", copied)
	}
	for name, want := range map[string]string{"plan.txt": "from chat", "conflict.txt": "unchanged"} {
		b, err := os.ReadFile(filepath.Join(dest, name))
		if err != nil || string(b) != want {
			t.Fatalf("%s %q %v", name, b, err)
		}
	}
	if _, err = os.Stat(filepath.Join(dest, "other.md")); !os.IsNotExist(err) {
		t.Fatal("copied unselected file")
	}
	if _, err = h.continueInProject(Request{ID: copied.ID, WorkspaceID: ws[0].ID}); err == nil {
		t.Fatal("copied a project chat")
	}
	if _, err = h.SendThread(ThreadSendRequest{ID: copied.ID, Repo: project.Path, Prompt: "Continue here"}); err != nil {
		t.Fatal(err)
	}
	if result := waitThread(t, h, copied.ID); len(result.Turns) != 2 || len(result.Items) != 4 {
		t.Fatalf("copied transcript %+v", result)
	}
	if prompt := <-prompts; !strings.Contains(prompt, "Original conversation") || !strings.Contains(prompt, "Source answer") || !strings.HasSuffix(prompt, "Continue here") {
		t.Fatalf("missing context %q", prompt)
	}
	if snap, err := h.GetThread(id); err != nil || !snap.Thread.IsProjectless() || len(snap.Items) != 2 {
		t.Fatalf("source changed: %+v %v", snap, err)
	}
	for scope, expected := range map[string]string{"projectless": id, "workspace": copied.ID, "all": copied.ID} {
		hits, err := h.db.SearchChatsInScope(ws[0].ID, scope, "conversation")
		if err != nil || len(hits) != 1 || hits[0].ID != expected {
			t.Fatalf("wrong %s results %+v %v", scope, hits, err)
		}
	}
}

func TestProjectlessFolderTrust(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	h.mu.Lock()
	defer h.mu.Unlock()
	p := Provider{Kind: "codex"}
	if _, err := h.projectlessFolder("chat", p, false, false); !errors.Is(err, errAgentFolderTrustRequired) {
		t.Fatalf("trust skipped: %v", err)
	}
	if _, err := h.projectlessFolder("chat", p, false, true); err != nil {
		t.Fatal(err)
	}
	if _, err := h.projectlessFolder("chat", p, false, false); err != nil {
		t.Fatal(err)
	}
	if _, err := h.projectlessFolder("other", p, false, false); !errors.Is(err, errAgentFolderTrustRequired) {
		t.Fatalf("trust leaked: %v", err)
	}
	if err := os.Symlink(t.TempDir(), chatScratchDir(h.store.Dir, "alias")); err != nil {
		t.Fatal(err)
	}
	if _, err := h.projectlessFolder("alias", p, true, false); err == nil {
		t.Fatal("accepted redirected scratch")
	}
}
