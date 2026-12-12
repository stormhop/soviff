package store

import (
	"database/sql"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestWorkspaceMigrationBeforeWorkspaceColumn(t *testing.T) {
	path := filepath.Join(t.TempDir(), "soviff.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = old.Exec(`CREATE TABLE threads(id TEXT PRIMARY KEY,repo TEXT,worktree TEXT,branch TEXT,base_commit TEXT,status TEXT DEFAULT 'idle',title TEXT,archived INTEGER,created_at TEXT,updated_at TEXT);
 INSERT INTO threads(id,repo,worktree,branch,base_commit,title,archived,created_at,updated_at) VALUES ('one','/project','','','','local',0,'2026-01-01','2026-01-02'),('two','/project','/linked','topic','abc','old task',1,'2026-01-01','2026-01-02'),('three','/project','/linked','topic','abc','second chat',0,'2026-01-02','2026-01-03');`)
	if err != nil {
		t.Fatal(err)
	}
	old.Close()
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	migrate := func() {
		t.Helper()
		if err := db.MigrateWorkspaces([]string{"/recent", "/project"}); err != nil {
			t.Fatal(err)
		}
	}
	migrate()
	projects, err := db.Projects()
	if err != nil || len(projects) != 2 {
		t.Fatalf("projects %v: %v", projects, err)
	}
	var assignments []string
	rows, err := db.db.Query("SELECT workspace_id FROM threads ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		assignments = append(assignments, id)
	}
	rows.Close()
	if len(assignments) != 3 || assignments[0] == assignments[1] || assignments[1] != assignments[2] {
		t.Fatal(assignments)
	}
	primary, err := db.Workspace(assignments[0])
	if err != nil || !primary.IsMain || primary.Path != "/project" {
		t.Fatal(primary, err)
	}
	linked, err := db.Workspace(assignments[1])
	if err != nil || linked.Branch != "topic" || linked.BaseRef != "abc" || linked.DisplayName != "old task" || !linked.IsArchived {
		t.Fatal(linked, err)
	}
	read := func() []model.Workspace {
		t.Helper()
		ws, err := db.Workspaces("")
		if err != nil {
			t.Fatal(err)
		}
		return ws
	}
	before := read()
	migrate()
	if len(before) != 3 || !reflect.DeepEqual(before, read()) {
		t.Fatal("migration changed existing workspaces")
	}
}
