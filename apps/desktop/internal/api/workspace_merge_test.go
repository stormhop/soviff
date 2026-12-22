package api

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestWorkspaceMergeRequiresCleanCommittedWork(t *testing.T) {
	root := repo(t)
	target := run(t, root, "branch", "--show-current")
	path := filepath.Join(t.TempDir(), "task")
	run(t, root, "worktree", "add", "-b", "task", path)
	w := model.Workspace{Path: path, Kind: "worktree"}
	preview := func() WorkspaceMergePreview {
		t.Helper()
		p, err := previewWorkspaceMerge(w, root, "")
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	if p := preview(); p.CommitsAhead != 0 || p.BlockedReason == "" || p.TargetBranch != strings.TrimSpace(target) {
		t.Fatalf("empty branch must not merge: %+v", p)
	}
	if err := os.WriteFile(filepath.Join(path, "feature.txt"), []byte("done\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if p := preview(); len(p.DirtyFiles) != 1 || p.BlockedReason == "" {
		t.Fatalf("dirty workspace must not merge: %+v", p)
	}
	run(t, path, "add", "feature.txt")
	run(t, path, "commit", "-m", "feature")
	p := preview()
	if p.CommitsAhead != 1 || p.BlockedReason != "" {
		t.Fatalf("clean branch should merge: %+v", p)
	}
	if err := mergeTaskBranch(model.Thread{Repo: root}, model.FinishCleanup{TargetBranch: p.TargetBranch, ExpectedHead: p.Head, TargetHead: p.TargetHead}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "feature.txt")); err != nil {
		t.Fatal(err)
	}
}

func TestDiscardSelectionCanBeUndone(t *testing.T) {
	root := repo(t)
	if err := os.WriteFile(filepath.Join(root, "tracked.txt"), []byte("one\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	run(t, root, "add", "tracked.txt")
	run(t, root, "commit", "-m", "tracked")
	want := map[string]string{"tracked.txt": "edited\n", "new.txt": "new\n"}
	for name, text := range want {
		if err := os.WriteFile(filepath.Join(root, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	v, err := readCheckout(root, true)
	if err != nil {
		t.Fatal(err)
	}
	req := Request{GitAction: GitAction{ExpectedHead: &v.Head, ExpectedBranch: &v.Branch, ExpectedIndex: &v.IndexTree}, Paths: []string{"tracked.txt", "new.txt"}, Action: "preview"}
	if req.Hash, err = discardSelection(t.Context(), root, req); err != nil {
		t.Fatal(err)
	}
	req.Action = "discard"
	token, err := discardSelection(t.Context(), root, req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(root, "new.txt")); !os.IsNotExist(err) {
		t.Fatal("new file was not discarded")
	}
	if err = UndoDiscard(root, token); err != nil {
		t.Fatal(err)
	}
	for name, text := range want {
		if data, err := os.ReadFile(filepath.Join(root, name)); err != nil || string(data) != text {
			t.Fatalf("%s was not restored: %q %v", name, data, err)
		}
	}
}
