package store

import (
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestIssueChatTime(t *testing.T) {
	s, err := Open(t.TempDir() + "/state.db")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	issue := &model.LinkedIssue{SiteID: "site", Key: "APP-1", Title: "Search"}
	for _, thread := range []model.Thread{{ID: "a", Repo: "/r", Issue: issue}, {ID: "b", Repo: "/r", Issue: issue}, {ID: "c", Repo: "/r"}} {
		if _, _, err := s.CreateThread(thread); err != nil {
			t.Fatal(err)
		}
	}
	saved, err := s.GetThread("a")
	if err != nil || saved.Thread.Issue == nil || *saved.Thread.Issue != *issue {
		t.Fatalf("linked issue: %+v %v", saved.Thread.Issue, err)
	}
	day := time.Date(2026, 12, 23, 0, 0, 0, 0, time.Local)
	turn := func(id, thread string, from, to time.Duration) {
		t.Helper()
		if _, err := s.db.Exec("INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at) VALUES(?,?,(SELECT count(*) FROM turns),'completed',?,?)", id, thread, formatTime(day.Add(from)), formatTime(day.Add(to))); err != nil {
			t.Fatal(err)
		}
	}
	turn("one", "a", 10*time.Hour, 11*time.Hour)
	turn("overlap", "b", 10*time.Hour+30*time.Minute, 11*time.Hour+30*time.Minute)
	turn("midnight", "a", 23*time.Hour+30*time.Minute, 24*time.Hour+15*time.Minute)
	turn("unlinked", "c", 12*time.Hour, 14*time.Hour)
	turn("waiting", "a", 15*time.Hour, 18*time.Hour)
	if _, err := s.db.Exec("INSERT INTO approvals(id,thread_id,turn_id,kind,status,created_at,resolved_at) VALUES('q','a','waiting','question','resolved',?,?)", formatTime(day.Add(15*time.Hour+10*time.Minute)), formatTime(day.Add(17*time.Hour+50*time.Minute))); err != nil {
		t.Fatal(err)
	}
	got, err := s.IssueChatTime(day, day.AddDate(0, 0, 2))
	if err != nil {
		t.Fatal(err)
	}
	want := []IssueTime{
		{SiteID: "site", Key: "APP-1", Title: "Search", Date: "2026-12-23", Seconds: (90 + 30 + 20) * 60},
		{SiteID: "site", Key: "APP-1", Title: "Search", Date: "2026-12-24", Seconds: 15 * 60},
	}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}
