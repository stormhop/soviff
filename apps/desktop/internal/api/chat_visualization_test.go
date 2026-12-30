package api

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestChatVisualizationRequiresMessageMarker(t *testing.T) {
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
	dir := t.TempDir()
	const fragment = "<div>График</div>"
	for _, name := range []string{"chart.html", "other.html", "secret.txt"} {
		write(t, dir, name, fragment)
	}
	file := func(name string) string { return filepath.Join(dir, name) }
	marker := func(path string) string {
		reference, _ := json.Marshal(map[string]string{"path": path, "mode": "wide"})
		return "\ue200visualize\ue202" + string(reference) + "\ue201"
	}
	answer := marker(file("chart.html")) + "\n\n" + marker(file("secret.txt")) + "\n\n" + marker(file("gone.html")) + "\n\n[link](" + file("other.html") + ")"
	history := store.ChatImport{Turns: []store.ImportedTurn{{ID: "turn", AnswerID: "reply", Answer: answer}}}
	thread, err := h.createThread(ThreadCreateRequest{WorkspaceID: workspaces[0].ID, Provider: "codex"}, &history)
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		item, path string
		want       bool
	}{
		{"reply", file("chart.html"), true},
		{"other", file("chart.html"), false},
		{"reply", file("other.html"), false},
		{"reply", file("secret.txt"), false},
		{"reply", file("gone.html"), false},
	} {
		request := Request{}
		request.ThreadID, request.ID, request.Text = thread.ID, test.item, test.path
		content, err := a.chatVisualization(workspaces[0], request)
		if (err == nil) != test.want || (test.want && content != fragment) {
			t.Errorf("%s %s: %q %v", test.item, test.path, content, err)
		}
	}
	body := map[string]any{"workspaceId": workspaces[0].ID, "threadId": thread.ID, "id": "reply", "text": file("chart.html")}
	var content string
	if rec := postJSON(t, a, "fs/chat-visualization", body); json.Unmarshal(rec.Body.Bytes(), &content) != nil || content != fragment {
		t.Fatal(rec.Body.String())
	}
}
