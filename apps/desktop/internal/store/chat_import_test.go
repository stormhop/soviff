package store

import (
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestImportHistoryRollsBackIncompleteChat(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	thread := model.Thread{ID: "history"}
	turn := ImportedTurn{ID: "turn", PromptID: "prompt", AnswerID: "answer", Prompt: "Question", Answer: "Answer"}
	imported := ChatImport{RemoteID: "remote", CreatedAt: time.Now().UTC().Add(-time.Hour), UpdatedAt: time.Now().UTC(), Turns: []ImportedTurn{turn, turn}}
	if _, _, err := db.ImportThread(thread, imported); err == nil {
		t.Fatal("duplicate turn accepted")
	}
	if _, err := db.GetThread(thread.ID); err == nil {
		t.Fatal("partially imported chat exists")
	}
	imported.Turns = imported.Turns[:1]
	if _, _, err := db.ImportThread(thread, imported); err != nil {
		t.Fatal(err)
	}
	snap, err := db.GetThread(thread.ID)
	if err != nil || len(snap.Items) != 2 || snap.Thread.RemoteID != imported.RemoteID || !snap.Thread.CreatedAt.Equal(imported.CreatedAt) {
		t.Fatal(snap, err)
	}
}

func TestImportedChatCanBeReplayed(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	now := time.Now().UTC()
	turns := []ImportedTurn{
		{ID: "t1", PromptID: "p1", AnswerID: "a1", Prompt: "First", Answer: "One", Started: now, Ended: now},
		{ID: "t2", PromptID: "p2", AnswerID: "a2", Prompt: "Second", Answer: "Two", Started: now, Ended: now},
	}
	if _, _, err := db.ImportThread(model.Thread{ID: "history"}, ChatImport{RemoteID: "remote", CreatedAt: now, UpdatedAt: now, Turns: turns}); err != nil {
		t.Fatal(err)
	}
	history, err := db.ChatReplay("history")
	if err != nil || len(history) != 2 || string(history[0]) != `{"user":"First","assistant":"One"}` || string(history[1]) != `{"user":"Second","assistant":"Two"}` {
		t.Fatalf("%s %v", history, err)
	}
}
