package workspaces

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/dirlink"
)

func TestApplyPathsSkipsLinksOutsideProject(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dest, outside := t.TempDir(), t.TempDir()
	if out, err := exec.Command("git", "init", "-q", root).CombinedOutput(); err != nil {
		t.Fatal(string(out))
	}
	for path, text := range map[string]string{
		filepath.Join(root, ".gitignore"):       "shared\ncopied\nincluded\nnested\ninside\ncache/\n",
		filepath.Join(root, ".worktreeinclude"): "included\nnested/secret\n",
		filepath.Join(outside, "secret"):        "secret",
	} {
		if err := os.WriteFile(path, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"shared", "copied", "included", "nested"} {
		if err := dirlink.Create(outside, filepath.Join(root, name)); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Mkdir(filepath.Join(root, "cache"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := dirlink.Create(filepath.Join(root, "cache"), filepath.Join(root, "inside")); err != nil {
		t.Fatal(err)
	}
	if _, err := ApplyPaths(context.Background(), root, dest, []string{"copied"}, []string{"shared", "inside"}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"shared", "copied", "included", "nested"} {
		if _, err := os.Lstat(filepath.Join(dest, name)); !os.IsNotExist(err) {
			t.Errorf("%s reached the worktree: %v", name, err)
		}
	}
	if target, err := os.Readlink(filepath.Join(dest, "inside")); err != nil || target != filepath.Join(root, "cache") {
		t.Errorf("link inside the project = %q, %v", target, err)
	}
}
