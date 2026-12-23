package api

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestWorkspaceFileIndexPasses(t *testing.T) {
	dir, untracked := t.TempDir(), testcli.PortableName("untracked\nname.ts")
	if out, err := exec.Command("git", "init", "-q", dir).CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	for name, value := range map[string]string{".gitignore": "*.log\n", "tracked.log": "a", "debug.log": "b", untracked: "c"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(value), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if out, err := exec.Command("git", "-C", dir, "add", "-f", "tracked.log").CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, tc := range []struct {
		folder, ignored bool
		want            []string
	}{
		{false, false, []string{".gitignore", "tracked.log", untracked}},
		{false, true, []string{"debug.log"}},
		{true, false, []string{".gitignore", "debug.log", "tracked.log", untracked}},
	} {
		got, err := workspaceFiles(context.Background(), root, tc.folder, tc.ignored, "")
		slices.Sort(got)
		if err != nil || !slices.Equal(got, tc.want) {
			t.Fatalf("got %q, %v; want %q", got, err, tc.want)
		}
	}
}
