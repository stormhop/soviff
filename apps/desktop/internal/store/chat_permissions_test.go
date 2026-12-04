package store

import (
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"
)

func TestMigrateChatPermissionsPreservesExplicitChoices(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "migration.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec("CREATE TABLE threads(id TEXT,settings_json TEXT); CREATE TABLE queue(id TEXT,meta_json TEXT); CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT)")
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]string{"full": "full-access", "full-access": "full-access", "default": "ask", "read-only": "ask", "ask": "ask", "auto": "auto", "accept-edits": "accept-edits", "own": "own", "": "ask"}
	for old := range cases {
		data := map[string]string{}
		if old != "" {
			data["mode"] = old
		}
		raw, _ := json.Marshal(data)
		if _, err := db.Exec("INSERT INTO threads VALUES(?,?);", old, string(raw)); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec("INSERT INTO queue VALUES(?,json_object('settings',json(?)))", old, string(raw)); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 2; i++ {
		if err := migrateChatPermissions(db); err != nil {
			t.Fatal(err)
		}
		for old, want := range cases {
			var thread, queued string
			err := db.QueryRow("SELECT json_extract(settings_json,'$.mode'), json_extract(meta_json,'$.settings.mode') FROM threads JOIN queue USING(id) WHERE id=?", old).Scan(&thread, &queued)
			if err != nil || thread != want || queued != want {
				t.Fatalf("mode %q after pass %d: thread %q, queue %q, err %v", old, i, thread, queued, err)
			}
		}
	}
}
