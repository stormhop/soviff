package store

import (
	"fmt"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestActivitySummaryServicesBySpace(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for i, event := range []struct {
		space, service, read string
		cleared              int
	}{
		{"work", "Jira", "", 0},
		{"work", "Jira", "", 0},
		{"work", "GitLab", "", 0},
		{"work", "GitLab", "2027-01-01T04:00:00Z", 0},
		{"work", "GitHub", "", 1},
		{"home", "GitHub", "", 0},
		{"home", "Jira", "", 0},
	} {
		_, err := db.db.Exec(`INSERT INTO service_activity(id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,created_at,read_at,cleared)
			VALUES(?,?,?,'a','p','service.comment','P','1','Ada','Event','','','2027-01-01T02:00:00Z',?,?)`, fmt.Sprint(i), event.space, event.service, event.read, event.cleared)
		if err != nil {
			t.Fatal(err)
		}
	}
	got, err := db.ActivitySummary()
	want := map[string]map[string]int{"work": {"Jira": 2, "GitLab": 1}, "home": {"GitHub": 1, "Jira": 1}}
	if err != nil || got.Unread != 5 || !reflect.DeepEqual(got.Services, want) {
		t.Fatalf("summary = %+v, error = %v", got, err)
	}
}

func TestActivityPageKeepsSnapshotBoundaryAndReadsFullServiceHistory(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	start := time.Now()
	tx, err := db.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	stmt, err := tx.Prepare(`INSERT INTO service_activity(id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 10000; i++ {
		at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).Format(time.RFC3339Nano)
		if _, err := stmt.Exec(fmt.Sprintf("jira:%05d", i), "space", "Jira", "account", "APP", "service.status", "APP", fmt.Sprintf("APP-%d", i), "Ada", fmt.Sprintf("Issue %d", i), "Status changed", "", at); err != nil {
			t.Fatal(err)
		}
	}
	if err := stmt.Close(); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	before := time.Since(start)
	start = time.Now()
	legacy, err := db.Activities()
	legacyDuration := time.Since(start)
	if err != nil || len(legacy) != 500 {
		t.Fatalf("legacy length=%d err=%v", len(legacy), err)
	}
	start = time.Now()
	page, err := db.ActivityPage(ActivityPageRequest{Page: 1, Limit: 20, Sources: []string{"Jira"}})
	pageDuration := time.Since(start)
	if err != nil || len(page.Items) != 20 || page.Total != 10000 || page.Unread != 10000 || page.Anchor == "" || page.Items[0].ID != "jira:09999" {
		t.Fatalf("page=%+v err=%v", page, err)
	}
	start = time.Now()
	summary, err := db.ActivitySummary()
	summaryDuration := time.Since(start)
	if err != nil || summary.Unread != 10000 || summary.Latest == nil {
		t.Fatalf("summary=%+v err=%v", summary, err)
	}
	start = time.Now()
	second, err := db.ActivityPage(ActivityPageRequest{Page: 2, Limit: 20, Sources: []string{"Jira"}, Anchor: page.Anchor})
	if err != nil || len(second.Items) != 20 || second.Items[0].ID == page.Items[19].ID {
		t.Fatalf("second=%+v err=%v", second, err)
	}
	if _, err := db.db.Exec(`INSERT INTO service_activity(id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, "jira:new", "space", "Jira", "account", "APP", "service.status", "APP", "APP-1", "Ada", "New issue", "Status changed", "", time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC).Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}
	third, err := db.ActivityPage(ActivityPageRequest{Page: 3, Limit: 20, Sources: []string{"Jira"}, Anchor: page.Anchor})
	if err != nil || third.NewCount != 1 || third.Total != 10000 {
		t.Fatalf("third=%+v err=%v", third, err)
	}
	if _, err := db.db.Exec(`DELETE FROM service_activity WHERE id='jira:09999'`); err != nil {
		t.Fatal(err)
	}
	fourth, err := db.ActivityPage(ActivityPageRequest{Page: 1, Limit: 20, Sources: []string{"Jira"}, Anchor: page.Anchor})
	if err != nil || fourth.Anchor != page.Anchor || fourth.Total != 9999 {
		t.Fatalf("fourth=%+v err=%v", fourth, err)
	}
	t.Logf("10k insert=%s legacy list(500)=%s paged first 20=%s summary=%s", before, legacyDuration, pageDuration, summaryDuration)
}

func TestActivityPageCombinesSources(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.db.Exec(`INSERT INTO activity(id,kind,title,body,created_at) VALUES('agent','completed','Agent','','2026-12-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	for _, service := range []string{"Jira", "GitLab", "GitHub"} {
		if _, err := db.db.Exec(`INSERT INTO service_activity(id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,created_at) VALUES(?,'s',?,'a','p','service.comment','P','1','Ada','Event','','','2026-12-02T00:00:00Z')`, service, service); err != nil {
			t.Fatal(err)
		}
	}
	for _, test := range []struct {
		sources []string
		want    int
	}{{nil, 4}, {[]string{"Agents"}, 1}, {[]string{"Jira", "GitHub"}, 2}, {[]string{"Agents", "GitLab"}, 2}, {[]string{"Agents", "Jira", "GitLab", "GitHub"}, 4}} {
		page, err := db.ActivityPage(ActivityPageRequest{Sources: test.sources})
		if err != nil || page.Total != test.want || page.Unread != test.want || len(page.Items) != test.want {
			t.Fatalf("sources=%v page=%+v err=%v", test.sources, page, err)
		}
	}
}

func TestActivityPageReadVersionsRestoreAndRelated(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	oldAt := formatTime(time.Now().Add(-time.Hour))
	newAt := formatTime(time.Now())
	for _, row := range []Activity{
		{ID: "jira:one", SpaceID: "s", Service: "Jira", AccountID: "a", ProjectID: "p", Kind: "service.status", Item: "APP-1", Title: "Status", CreatedAt: oldAt},
		{ID: "jira:two", SpaceID: "s", Service: "Jira", AccountID: "a", ProjectID: "p", Kind: "service.comment", Item: "APP-1", Title: "Comment", CreatedAt: oldAt},
	} {
		if _, err := db.db.Exec(`INSERT INTO service_activity(id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, row.ID, row.SpaceID, row.Service, row.AccountID, row.ProjectID, row.Kind, row.Context, row.Item, row.Actor, row.Title, row.Body, row.URL, row.CreatedAt); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.AddServiceEvents([]Activity{{ID: "jira:one", SpaceID: "s", Service: "Jira", AccountID: "a", ProjectID: "p", Kind: "service.status", Item: "APP-1", Title: "Status", CreatedAt: newAt}}); err != nil {
		t.Fatal(err)
	}
	if err := db.ChangeActivityVersioned("read", []string{"jira:one"}, "", map[string]string{"jira:one": oldAt}, ""); err != nil {
		t.Fatal(err)
	}
	var readAt string
	if err := db.db.QueryRow(`SELECT read_at FROM service_activity WHERE id='jira:one'`).Scan(&readAt); err != nil || readAt != "" {
		t.Fatalf("updated event marked read: %q %v", readAt, err)
	}
	related, err := db.ActivityRelated("jira:one")
	if err != nil || len(related) != 1 || related[0].ID != "jira:two" {
		t.Fatalf("related=%+v err=%v", related, err)
	}
	if _, err := db.db.Exec(`UPDATE service_activity SET read_at=? WHERE id='jira:two'`, oldAt); err != nil {
		t.Fatal(err)
	}
	if err := db.ChangeActivity("clear", []string{"jira:two"}, ""); err != nil {
		t.Fatal(err)
	}
	if err := db.ChangeActivity("restore", []string{"jira:two"}, ""); err != nil {
		t.Fatal(err)
	}
	related, err = db.ActivityRelated("jira:one")
	if err != nil || len(related) != 1 {
		t.Fatalf("restored related=%+v err=%v", related, err)
	}
	if err := db.db.QueryRow(`SELECT read_at FROM service_activity WHERE id='jira:two'`).Scan(&readAt); err != nil || readAt != oldAt {
		t.Fatalf("restore changed read state: %q %v", readAt, err)
	}
}

func TestActivityPageMixedTenThousandAgentRowsAndServiceRows(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.AddProject(model.Project{ID: "p", Path: "/tmp/activity-bench", DisplayName: "Project"}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := db.Workspaces("p")
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	ws := workspaces[0].ID
	tx, err := db.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	activityStmt, err := tx.Prepare(`INSERT INTO activity(id,workspace_id,thread_id,kind,title,body,created_at) VALUES(?,?,?,'completed',?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).Format(time.RFC3339Nano)
	for i := 0; i < 10000; i++ {
		if _, err := activityStmt.Exec(fmt.Sprintf("agent:%05d", i), ws, "thread", fmt.Sprintf("Task %d", i), "Done", at); err != nil {
			t.Fatal(err)
		}
	}
	if err := activityStmt.Close(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if _, err := tx.Exec(`INSERT INTO service_activity(id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, fmt.Sprintf("jira:%d", i), "space", "Jira", "account", "p", "service.status", "P", fmt.Sprintf("APP-%d", i), "Ada", fmt.Sprintf("Jira %d", i), "Changed", "", at); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	page, err := db.ActivityPage(ActivityPageRequest{Page: 1, Limit: 20})
	elapsed := time.Since(started)
	if err != nil || page.Total != 10002 || len(page.Items) != 20 || page.Items[0].ID != "jira:1" {
		t.Fatalf("page=%+v err=%v", page, err)
	}
	readAt := "2026-11-30T12:00:00Z"
	if _, err := db.db.Exec(`UPDATE activity SET read_at=? WHERE id='agent:00000'`, readAt); err != nil {
		t.Fatal(err)
	}
	if err := db.ChangeActivity("clear", []string{"agent:00000"}, ""); err != nil {
		t.Fatal(err)
	}
	if err := db.ChangeActivity("restore", []string{"agent:00000"}, ""); err != nil {
		t.Fatal(err)
	}
	var restored string
	if err := db.db.QueryRow(`SELECT read_at FROM activity WHERE id='agent:00000'`).Scan(&restored); err != nil || restored != readAt {
		t.Fatalf("local clear/restore readAt=%q err=%v", restored, err)
	}
	t.Logf("10k agent + 2 service events: first 20 in %s, total %d", elapsed, page.Total)
}

func TestActivityLateDeliveryAndScopedReadAll(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	now := time.Now()
	latest := Activity{ID: "first", Service: "Jira", Item: "APP-1", Kind: "service.status", CreatedAt: formatTime(now)}
	late := Activity{ID: "late", Service: "Jira", Item: "APP-2", Kind: "service.comment", CreatedAt: formatTime(now.Add(-time.Hour))}
	if _, err = db.AddServiceEvents([]Activity{latest}); err != nil {
		t.Fatal(err)
	}
	first, err := db.ActivityPage(ActivityPageRequest{})
	if err != nil || first.Total != 1 {
		t.Fatal(first, err)
	}
	if _, err = db.AddServiceEvents([]Activity{late}); err != nil {
		t.Fatal(err)
	}
	if err = db.ChangeActivityVersioned("read-all", nil, "", nil, first.Anchor); err != nil {
		t.Fatal(err)
	}
	page, err := db.ActivityPage(ActivityPageRequest{Anchor: first.Anchor, Limit: 1})
	if err != nil || page.Total != 1 || page.IncomingPage != 2 || page.NewCount != 1 || page.Incoming == nil || page.Incoming.ID != late.ID || page.Items[0].ReadAt == "" {
		t.Fatal(page, err)
	}
	summary, err := db.ActivitySummary()
	if err != nil || summary.Unread != 1 || summary.Latest == nil || summary.Latest.ID != "late" {
		t.Fatal(summary, err)
	}
	if err = db.ChangeActivity("clear", []string{late.ID}, ""); err != nil {
		t.Fatal(err)
	}
	summary, err = db.ActivitySummary()
	if err != nil || summary.Unread != 0 || summary.Latest != nil {
		t.Fatal(summary, err)
	}
	page, err = db.ActivityPage(ActivityPageRequest{Anchor: first.Anchor})
	if err != nil || page.NewCount != 0 {
		t.Fatal(page, err)
	}
}
