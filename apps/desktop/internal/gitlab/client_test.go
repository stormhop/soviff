package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestRunReturnsDeadlineInsteadOfProcessError(t *testing.T) {
	dir := t.TempDir()
	testcli.Script(t, filepath.Join(dir, "glab"), "#!/bin/sh\nexec sleep 5\n")
	testcli.PrependPath(t, dir)
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if _, err := Run(ctx, "api", "issues"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline exceeded, got %v", err)
	}
}

func TestPipeline(t *testing.T) {
	dir := t.TempDir()
	f, e := filepath.Abs("testdata/mrs.json")
	if e != nil {
		t.Fatal(e)
	}
	t.Setenv("MR_FIXTURE", f)
	script := `#!/bin/sh
case "$1 $2 $4" in
 "api --hostname graphql") printf 'HTTP/1.1 200 OK\r\n\r\n';cat "$MR_FIXTURE";;
 *) exit 1;;
esac
`
	testcli.Script(t, filepath.Join(dir, "glab"), script)
	testcli.PrependPath(t, dir)
	var client Client
	rows, e := client.Reviews(context.Background(), dir, "example/sample", []string{"feat"})
	if e != nil || len(rows["feat"].Checks) != 1 || rows["feat"].Checks[0].Status != "failed" {
		t.Fatal(rows, e)
	}
}

func TestDiscussionComments(t *testing.T) {
	dir := t.TempDir()
	fixture, err := filepath.Abs("testdata/discussions.json")
	if err != nil {
		t.Fatal(err)
	}
	script := `#!/bin/sh
case "$*" in
 *merge_requests/42/discussions*) cat "$DISCUSSION_FIXTURE";;
 *) echo "unexpected glab request: $*" >&2; exit 1;;
esac
`
	testcli.Script(t, filepath.Join(dir, "glab"), script)
	t.Setenv("DISCUSSION_FIXTURE", fixture)
	testcli.PrependPath(t, dir)
	var review github.Review
	review.Number = 42
	if err = Details(context.Background(), dir, "example/sample", &review, ""); err != nil {
		t.Fatal(err)
	}
	if len(review.Comments) != 4 {
		t.Fatal(review.Comments)
	}
	line := review.Comments[0]
	if line.Line != 12 || line.Context != "Line 12" || line.Path != "src/main.go" || len(line.Messages) != 2 || line.Messages[0].Body != "Check this branch.\nThe condition needs another case." || line.Messages[0].CreatedAt != "2026-12-10T10:00:00Z" || line.Text != "maria: Check this branch.\nThe condition needs another case.\nalex: Added the missing case." {
		t.Fatal(line)
	}
	old := review.Comments[1]
	if old.Line != -19 || old.Context != "Old line 19" || old.Path != "src/old.go" {
		t.Fatal(old)
	}
	general := review.Comments[2]
	if general.Line != 0 || general.Context != "" || general.Path != "" || len(general.Messages) != 2 {
		t.Fatal(general)
	}
	zero := review.Comments[3]
	if zero.Line != 0 || zero.Context != "" {
		t.Fatal(zero)
	}
	if _, err := json.Marshal(review.Comments); err != nil {
		t.Fatal(err)
	}
}
