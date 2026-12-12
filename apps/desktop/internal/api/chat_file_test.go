package api

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestExternalChatFileUsesOriginalMessage(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	project := Request{}
	project.Path = repo(t)
	result, err := a.workspaceRoute("project/add", project)
	if err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.workspaceList(result.(model.Project).ID)
	if err != nil {
		t.Fatal(err)
	}
	w := workspaces[0]
	file := filepath.Join(t.TempDir(), "example file.sql")
	if err = os.WriteFile(file, []byte("SELECT 42;"), 0600); err != nil {
		t.Fatal(err)
	}
	canonical, err := filepath.EvalSymlinks(file)
	if err != nil {
		t.Fatal(err)
	}
	history := store.ChatImport{Turns: []store.ImportedTurn{{ID: "turn", AnswerID: "msg", Answer: "[SQL](<" + file + ":3>)"}}}
	thread, err := h.createThread(ThreadCreateRequest{WorkspaceID: w.ID, Provider: "codex"}, &history)
	if err != nil {
		t.Fatal(err)
	}
	r := Request{ThreadID: thread.ID, ID: "msg", Text: file + ":3"}
	r.Path = canonical
	result, err = a.chatFile(w, r, true)
	if err != nil || result.(editorFile).Content != "SELECT 42;" {
		t.Fatal(result, err)
	}
	r.ID = "unrelated"
	if _, err = a.chatFile(w, r, true); err == nil {
		t.Fatal("unrelated message opened a file")
	}
	r.ID = "msg"
	r.Path += ".other"
	if _, err = a.chatFile(w, r, true); err == nil {
		t.Fatal("changed destination accepted")
	}
}
