package api

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/dirlink"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestDirectoryLinksDoNotLeaveWorkspace(t *testing.T) {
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
	outside := t.TempDir()
	write(t, outside, "secret.txt", "secret")
	if err := os.Mkdir(filepath.Join(outside, "nested"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := dirlink.Create(outside, filepath.Join(w.Path, "escape")); err != nil {
		t.Fatal(err)
	}

	for _, cwd := range []string{"escape", "escape/nested", filepath.Join(w.Path, "escape")} {
		body, err := json.Marshal(pty.Request{Spec: pty.Spec{WorkspaceID: w.ID, Cwd: cwd}})
		if err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest("POST", "/api/pty/open", bytes.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		a.terminalHTTP(response, request, "open")
		if response.Code != 400 || !strings.Contains(response.Body.String(), "Invalid terminal directory") {
			t.Errorf("terminal in %q returned %d: %s", cwd, response.Code, response.Body.String())
		}
	}

	history := store.ChatImport{Turns: []store.ImportedTurn{{ID: "turn", AnswerID: "msg", Answer: "[File](escape/secret.txt)"}}}
	thread, err := h.createThread(ThreadCreateRequest{WorkspaceID: w.ID, Provider: "codex"}, &history)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := a.chatFile(w, Request{ThreadID: thread.ID, ID: "msg", Text: "escape"}, false); err == nil {
		t.Errorf("unlinked directory opened: %+v", got)
	}
	target, err := a.chatFile(w, Request{ThreadID: thread.ID, ID: "msg", Text: "escape/secret.txt"}, false)
	if err != nil {
		t.Fatal(err)
	}
	if got := target.(chatFileTarget); got.Relative != "" || filepath.Base(got.Path) != "secret.txt" || pathWithin(got.Path, w.Path) {
		t.Errorf("outside file reported inside the workspace: %+v", got)
	}

	root, err := os.OpenRoot(w.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if file, err := readEditorFile(root, filepath.Join("escape", "secret.txt")); err == nil {
		t.Errorf("editor read %q through a link", file.Content)
	}
	write := Request{Content: "changed"}
	write.Path = filepath.Join("escape", "secret.txt")
	if _, err := a.writeEditorFile(root, write); err == nil {
		t.Error("editor wrote through a link")
	}
	if attachment, err := chatAttachment(w.Path, "escape/secret.txt"); err == nil {
		t.Errorf("attached %q through a link", attachment.Content)
	}
	if data, err := os.ReadFile(filepath.Join(outside, "secret.txt")); err != nil || string(data) != "secret" {
		t.Errorf("outside file = %q, %v", data, err)
	}
}
