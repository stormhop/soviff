package store

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestProjectlessActivityUpgrade(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.db")
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { db.Close() }()
	if err = db.AddProject(model.Project{ID: "p", Path: "/test", DisplayName: "Test"}); err != nil {
		t.Fatal(err)
	}
	ws, err := db.Workspaces("p")
	if err != nil || len(ws) != 1 {
		t.Fatal(ws, err)
	}
	legacy := strings.Replace(activitySchema, "workspace_id TEXT REFERENCES", "workspace_id TEXT NOT NULL REFERENCES", 1)
	if _, err = db.db.Exec("DROP TABLE activity;" + legacy); err != nil {
		t.Fatal(err)
	}
	if _, err = db.db.Exec(`INSERT INTO activity(rowid,id,workspace_id,kind,title,body,created_at,read_at)
 VALUES(42,'original',?,'completed','Title','Body','2026-03-01T10:00:00Z','2026-03-01T10:10:00Z')`, ws[0].ID); err != nil {
		t.Fatal(err)
	}
	db.Close()
	db, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	var row int
	if err = db.db.QueryRow("SELECT rowid FROM activity WHERE id='original' AND read_at<>'' AND body='Body'").Scan(&row); err != nil || row != 42 {
		t.Fatal(row, err)
	}
	if _, err = db.db.Exec(`INSERT INTO activity(id,workspace_id,kind,title,body,created_at) VALUES('invalid','absent','','','','')`); err == nil {
		t.Fatal("lost workspace foreign key")
	}
	if _, _, err = db.CreateThread(model.Thread{ID: "global", Title: "Ideas", Provider: "fake"}); err != nil {
		t.Fatal(err)
	}
	if err = db.MigrateWorkspaces(nil); err != nil {
		t.Fatal(err)
	}
	if snap, err := db.GetThreadState("global"); err != nil || !snap.Thread.IsProjectless() {
		t.Fatal(snap, err)
	}
	for _, id := range []string{"a", "b"} {
		if _, err = db.RequestApproval(model.Approval{ID: id, ThreadID: "global", Kind: "command", Summary: "Inspect folder"}); err != nil {
			t.Fatal(err)
		}
	}
	if err = db.ChangeActivity("visit", nil, ws[0].ID); err != nil {
		t.Fatal(err)
	}
	if s, err := db.ActivitySummary(); err != nil || len(s.Waiting) != 2 || s.Unread != 2 || s.Waiting[0].WorkspaceID != "" || s.Waiting[0].SpaceID != "" || s.Waiting[0].TabID != "chat:global" {
		t.Fatal(s, err)
	}
	if p, err := db.ActivityPage(ActivityPageRequest{}); err != nil || p.Total != 3 || p.Waiting != 2 {
		t.Fatal(p, err)
	}
	if related, err := db.ActivityRelated("approval:a"); err != nil || len(related) != 1 || related[0].ID != "approval:b" {
		t.Fatal(related, err)
	}
	if _, _, err = db.ResolveApproval("a", "allow"); err != nil {
		t.Fatal(err)
	}
	if n, err := db.UnreadActivity(); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if err = db.MarkThreadRead("global", 10000); err != nil {
		t.Fatal(err)
	}
	if n, err := db.UnreadActivity(); err != nil || n != 0 {
		t.Fatal(n, err)
	}
	if _, err = db.DeleteThread("global"); err != nil {
		t.Fatal(err)
	}
	if items, err := db.Activities(); err != nil || len(items) != 1 || items[0].ID != "original" {
		t.Fatal(items, err)
	}
}
