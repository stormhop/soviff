package store

import (
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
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
