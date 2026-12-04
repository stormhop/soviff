package gitlab

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestPipeline(t *testing.T) {
	dir := t.TempDir()
	f, e := filepath.Abs("testdata/mrs.json")
	if e != nil {
		t.Fatal(e)
	}
	t.Setenv("MR_FIXTURE", f)
	script := `#!/bin/sh
case "$1 $2" in
 "api graphql") printf 'HTTP/1.1 200 OK\r\n\r\n';cat "$MR_FIXTURE";;
 *) exit 1;;
esac
`
	if e = os.WriteFile(filepath.Join(dir, "glab"), []byte(script), 0700); e != nil {
		t.Fatal(e)
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	var client Client
	rows, e := client.Reviews(context.Background(), dir, "example/sample", []string{"feat"})
	if e != nil || len(rows["feat"].Checks) != 1 || rows["feat"].Checks[0].Status != "failed" {
		t.Fatal(rows, e)
	}
}
