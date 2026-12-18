package store

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestTeamTurnTotalsAndConcurrency(t *testing.T) {
	var stats TeamStats
	stats.concurrency([]teamEdge{{2200, -1}, {100, 1}, {2600, -1}, {300, 1}, {500, -1}, {2200, 1}})
	if stats.Peak != 2 || stats.Busy != 2500 || stats.Average != 1.08 {
		t.Fatal(stats)
	}
	s, err := Open(filepath.Join(t.TempDir(), "team.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	_, err = s.db.Exec(`INSERT INTO orch_runs VALUES('r','c','task');
 INSERT INTO orch_team_runs VALUES('r','c','ws','team',1,'{}',2,0,0);
 INSERT INTO orch_team_plan(runId,createdAt) VALUES('r','2026-01-01T00:00:00Z')`)
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = s.CreateThread(model.Thread{ID: "writer", Repo: t.TempDir(), Provider: "codex"})
	if err != nil {
		t.Fatal(err)
	}
	for i, id := range []string{"d1", "d2"} {
		turn := "t" + id
		if _, _, err = s.StartTurn(model.Turn{ID: turn, ThreadID: "writer"}, model.Item{}, "codex", "", model.TurnSettings{}); err != nil {
			t.Fatal(err)
		}
		_, err = s.db.Exec(`INSERT INTO orch_team_turns VALUES(?, 'r', ?)`, turn, id)
		if err != nil {
			t.Fatal(err)
		}
		_, err = s.CompleteTurn("writer", turn, "completed", model.ThreadCompleted, model.Usage{InputTokens: (i + 1) * 100, OutputTokens: (i + 1) * 10})
		if err != nil {
			t.Fatal(err)
		}
	}
	totals, err := s.TeamTokens("r")
	if err != nil || totals["d1"] != 110 || totals["d2"] != 110 {
		t.Fatal(totals, err)
	}
	if _, err = s.TeamStats("r", time.Now()); err != nil {
		t.Fatal(err)
	}
}
