package store

import (
	"encoding/json"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestChatSearchLifecycle(t *testing.T) {
	s, e := Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	th, _, e := s.CreateLegacyThread(model.Thread{ID: "alpha", Title: "Chat", Repo: t.TempDir()})
	if e != nil {
		t.Fatal(e)
	}
	item := model.Item{ID: "message", TurnID: "turn", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"blue notebook"}`)}
	_, _, e = s.StartTurn(model.Turn{ID: "turn", ThreadID: "alpha"}, item, "provider", "", model.TurnSettings{})
	if e != nil {
		t.Fatal(e)
	}
	check := func(ws, query string, n int) {
		t.Helper()
		rows, e := s.SearchChats(ws, query)
		if e != nil || len(rows) != n {
			t.Fatalf("%s %s: %v %v", ws, query, rows, e)
		}
	}
	check(th.WorkspaceID, "note", 1)
	if _, e := s.db.Exec("UPDATE threads SET title='Исправить панель Git' WHERE id='alpha'"); e != nil {
		t.Fatal(e)
	}
	results, e := s.SearchChats(th.WorkspaceID, "ПАНЕЛЬ")
	if e != nil || len(results) != 1 || results[0].Relevance != 2 || !results[0].HasMessages || results[0].Preview != "blue notebook" || results[0].CreatedAt == "" {
		t.Fatal(results, e)
	}
	check("other", "note", 0)
	item.Payload = json.RawMessage(`{"text":"yellow pencil"}`)
	if _, e = s.CompleteItem("alpha", item); e != nil {
		t.Fatal(e)
	}
	check(th.WorkspaceID, "note", 0)
	check(th.WorkspaceID, "pencil", 1)
	latest, e := s.ChatMessages(th.ID, 0, true)
	if e != nil || len(latest) != 1 || latest[0].Role != "User" || latest[0].Text != "yellow pencil" {
		t.Fatalf("recent chat messages: %+v %v", latest, e)
	}
	if _, e = s.db.Exec("DROP TRIGGER chat_fts_insert;DROP TRIGGER chat_fts_delete;DROP TRIGGER chat_fts_update;DROP TABLE chat_fts"); e != nil {
		t.Fatal(e)
	}
	if e = initChatSearch(s.db); e != nil {
		t.Fatal(e)
	}
	check(th.WorkspaceID, "pencil", 1)
	if e = s.RebuildChatSearch(); e != nil {
		t.Fatal(e)
	}
	check(th.WorkspaceID, "yellow", 1)
	if _, e = s.db.Exec("DELETE FROM threads WHERE id='alpha'"); e != nil {
		t.Fatal(e)
	}
	var n int
	if e = s.db.QueryRow("SELECT count(*) FROM chat_fts").Scan(&n); e != nil || n != 0 {
		t.Fatal(n, e)
	}
}

func TestChatSearchScopeAndWorkspaceOwnership(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	rootA := t.TempDir()
	rootB := t.TempDir()
	projects := []model.Project{
		{ID: "project-a", Path: rootA, Kind: "folder", DisplayName: "Project A", AddedAt: time.Now()},
		{ID: "project-b", Path: rootB, Kind: "folder", DisplayName: "Project B", AddedAt: time.Now()},
	}
	for _, project := range projects {
		if err := s.AddProject(project); err != nil {
			t.Fatal(err)
		}
	}
	workspacesA, err := s.Workspaces("project-a")
	if err != nil || len(workspacesA) != 1 {
		t.Fatalf("workspaces A %+v %v", workspacesA, err)
	}
	workspacesB, err := s.Workspaces("project-b")
	if err != nil || len(workspacesB) != 1 {
		t.Fatalf("workspaces B %+v %v", workspacesB, err)
	}
	for _, row := range []struct{ id, ws, path string }{
		{"chat-a", workspacesA[0].ID, rootA},
		{"chat-b", workspacesB[0].ID, rootB},
	} {
		if _, _, err := s.CreateThread(model.Thread{ID: row.id, WorkspaceID: row.ws, Repo: row.path, Title: row.id}); err != nil {
			t.Fatal(err)
		}
	}
	projectRows, err := s.SearchChatsInScope(workspacesA[0].ID, "project", "")
	if err != nil || len(projectRows) != 1 || projectRows[0].ID != "chat-a" || projectRows[0].WorkspaceID != workspacesA[0].ID {
		t.Fatalf("project scope %+v %v", projectRows, err)
	}
	allRows, err := s.SearchChatsInScope(workspacesA[0].ID, "all", "")
	if err != nil || len(allRows) != 2 {
		t.Fatalf("all scope %+v %v", allRows, err)
	}
	for _, row := range allRows {
		if row.ID == "chat-b" && row.WorkspaceID != workspacesB[0].ID {
			t.Fatalf("chat B owner %q", row.WorkspaceID)
		}
	}
	if _, err := s.db.Exec("UPDATE threads SET workspace_id='',archived=1 WHERE id='chat-a'"); err != nil {
		t.Fatal(err)
	}
	archived, err := s.SearchChatsInScope(workspacesA[0].ID, "project", "")
	if err != nil || len(archived) != 1 || archived[0].WorkspaceID != workspacesA[0].ID {
		t.Fatalf("archived owner %+v %v", archived, err)
	}
	if filepath.Clean(archived[0].WorkspaceID) != workspacesA[0].ID {
		t.Fatalf("unexpected workspace id %q", archived[0].WorkspaceID)
	}
	linked := model.Workspace{ID: "feature", ProjectID: projects[0].ID, Path: filepath.Join(rootA, "linked"), Kind: "worktree", DisplayName: "feature"}
	if err := s.InsertWorkspace(linked); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.CreateThread(model.Thread{ID: "history-kept", WorkspaceID: linked.ID, Repo: rootA, Title: "Saved conversation"}); err != nil {
		t.Fatal(err)
	}
	if err := s.RemoveWorkspace(linked, false); err != nil {
		t.Fatal(err)
	}
	removed, err := s.SearchChatsInScope(workspacesA[0].ID, "project", "Saved conversation")
	if err != nil || len(removed) != 1 || removed[0].Folder != linked.Path || removed[0].WorkspaceID != "" {
		t.Fatal(removed, err)
	}
	local, err := s.SearchChatsInScope(workspacesA[0].ID, "workspace", "Saved conversation")
	if err != nil || len(local) != 0 {
		t.Fatal(local, err)
	}
	if err := s.InsertWorkspace(linked); err != nil {
		t.Fatal(err)
	}
	reconnected, err := s.SearchChatsInScope(linked.ID, "workspace", "Saved conversation")
	if err != nil || len(reconnected) != 1 || reconnected[0].WorkspaceID != linked.ID {
		t.Fatal(reconnected, err)
	}

}

func TestChatEvidenceStartsAtTheMatch(t *testing.T) {
	text := strings.Repeat("вводный текст ", 40) + "Миграция базы"
	if got := chatEvidence(text, "миграция"); !strings.HasSuffix(got, "Миграция базы") || len([]rune(got)) != 63 {
		t.Fatalf("%q", got)
	}
	s, err := Open(t.TempDir() + "/chat.db")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, _, err = s.CreateLegacyThread(model.Thread{ID: "chat", Repo: "/repo", Title: "Chat"}); err != nil {
		t.Fatal(err)
	}
	payload, _ := json.Marshal(model.MessagePayload{Text: text})
	if _, _, err = s.StartTurn(model.Turn{ID: "turn", ThreadID: "chat"}, model.Item{ID: "item", Kind: model.ItemUserMessage, Payload: payload}, "codex", "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	hits, err := s.SearchChatsInScope("", "all", "миграция")
	if err != nil || len(hits) != 1 || !strings.HasSuffix(hits[0].Evidence, "Миграция базы") {
		t.Fatalf("%+v %v", hits, err)
	}
}
