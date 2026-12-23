package github

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func fixture(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	script, e := os.ReadFile("testdata/gh")
	if e != nil {
		t.Fatal(e)
	}
	testcli.Script(t, filepath.Join(dir, "gh"), string(script))
	f, e := filepath.Abs("testdata")
	if e != nil {
		t.Fatal(e)
	}
	t.Setenv("FIXTURES", f)
	testcli.PrependPath(t, dir)
}
func TestReviewsAndActions(t *testing.T) {
	fixture(t)
	var c Client
	ctx := context.Background()
	for range 2 {
		rows, e := c.Reviews(ctx, "", "example", "notebook", []string{"main", "other"})
		r := rows["main"]
		if e != nil || r.Number != 42 || len(r.Checks) != 2 || r.Checks[0].Run != "918" || len(r.Comments) != 3 || r.Comments[0].CommentID != "comment1" {
			t.Fatal(rows, e)
		}
		legacy := r.Comments[0]
		if legacy.Line != 0 || legacy.Context != "@@ search @@" || legacy.Text != "dev: Handle empty queries" || len(legacy.Messages) != 1 || legacy.Messages[0].Author != "dev" {
			t.Fatal(legacy)
		}
		thread := r.Comments[1]
		if thread.Line != -8 || thread.Context != "@@ -8,2 +8,2 @@" || len(thread.Messages) != 2 || thread.Messages[0].Body != "Please update this check.\nKeep this explanation on its own line." || thread.Messages[0].CreatedAt != "2026-12-10T12:30:00Z" || thread.Text != "sam: Please update this check.\nKeep this explanation on its own line.\ndev: Updated." {
			t.Fatal(thread)
		}
		if r.Comments[2].Line != 10 {
			t.Fatal(r.Comments[2])
		}
	}
	data, e := Log(ctx, "", "918")
	if e != nil || !strings.Contains(data, "TestSearch") {
		t.Fatal(data, e)
	}
	for _, a := range []string{"reply", "resolve", "react"} {
		if e := Thread(ctx, "", a, "id", "text"); e != nil {
			t.Fatal(e)
		}
	}
	url, e := Create(ctx, "", "example/notebook", "Title", "Body", "main", "other", true, nil)
	if e != nil || !strings.HasSuffix(url, "/42") {
		t.Fatal(url, e)
	}
	t.Setenv("RATE_LIMIT", "true")
	_, e = c.Reviews(ctx, "", "example", "notebook", []string{"main"})
	if e == nil {
		t.Fatal("missing quota error")
	}
	t.Setenv("RATE_LIMIT", "")
	_, e = c.Reviews(ctx, "", "example", "notebook", []string{"main"})
	if e == nil {
		t.Fatal("missing backoff")
	}
}
func TestTaskReviews(t *testing.T) {
	fixture(t)
	rows, err := Tasks(context.Background(), "", "example/notebook", "", 1)
	if err != nil || len(rows) != 2 || rows[1].Checks != "FAILURE" || len(rows[1].Reviewers) != 1 {
		t.Fatal(rows, err)
	}
}
func TestLogTail(t *testing.T) {
	var w logTail
	w.Write([]byte(strings.Repeat("x", 70000)))
	w.Write([]byte("last line"))
	if len(w) != 64000 || !strings.HasSuffix(string(w), "last line") {
		t.Fatal("incorrect log tail")
	}
}
