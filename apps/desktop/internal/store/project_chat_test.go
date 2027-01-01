package store

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestProjectChatClearedJournal(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "chat.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	root := t.TempDir()
	if err := db.AddProject(model.Project{ID: "project", Path: root}); err != nil {
		t.Fatal(err)
	}
	ws, err := db.Workspaces("project")
	if err != nil || len(ws) != 1 {
		t.Fatal(err)
	}
	if _, _, err := db.CreateThread(model.Thread{ID: "chat", WorkspaceID: ws[0].ID, Repo: root}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := db.StartTurn(model.Turn{ID: "turn", ThreadID: "chat"}, model.Item{ID: "user", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"question"}`)}, "fake", "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.StartItem("chat", model.Item{ID: "message", TurnID: "turn", Kind: model.ItemAssistantMessage, Payload: json.RawMessage(`{"text":""}`)}); err != nil {
		t.Fatal(err)
	}
	first, err := db.AppendItemDelta("chat", "turn", "message", "start")
	if err != nil {
		t.Fatal(err)
	}
	text := strings.Repeat("ж🌍", 100000)
	if _, err := db.AppendItemDelta("chat", "turn", "message", text); err != nil {
		t.Fatal(err)
	}
	if _, err := db.db.Exec("DELETE FROM events WHERE thread_id=?", "chat"); err != nil {
		t.Fatal(err)
	}
	check := func(expected string) {
		t.Helper()
		f, err := db.SyncProjectChat(t.Context(), "project", "chat", first.Seq)
		if err != nil || f.Snapshot == nil || len(f.Snapshot.Items) != 2 || f.Snapshot.Items[1].Text != expected {
			t.Fatal("incomplete snapshot", err)
		}
		desktop, err := db.GetThread("chat")
		var payload model.MessagePayload
		if err != nil || json.Unmarshal(desktop.Items[1].Payload, &payload) != nil || payload.Text != expected {
			t.Fatal("desktop mismatch", err)
		}
	}
	check("start" + text)
	if _, err := db.AppendItemDelta("chat", "turn", "message", "end"); err != nil {
		t.Fatal(err)
	}
	check("start" + text + "end")
}
