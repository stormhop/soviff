package api

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

func safetyRepo(t *testing.T) string {
	t.Helper()
	root, err := filepath.EvalSymlinks(repo(t))
	if err != nil {
		t.Fatal(err)
	}
	run(t, root, "config", "core.excludesFile", filepath.Join(t.TempDir(), "none"))
	return root
}

func safetyRequest(t *testing.T, root string, req Request) Request {
	t.Helper()
	v, err := readCheckout(root, true)
	if err != nil {
		t.Fatal(err)
	}
	req.ExpectedHead, req.ExpectedBranch, req.ExpectedIndex = &v.Head, &v.Branch, &v.IndexTree
	return req
}

func discardFile(t *testing.T, root, path string) (string, error) {
	t.Helper()
	preview, err := IndexPreview(Query{Repo: root, Mode: "unstaged", Path: path})
	if err != nil {
		t.Fatal(err)
	}
	req := safetyRequest(t, root, Request{Query: Query{Path: path}})
	req.GitAction.Hash = preview.Hash
	token, err := (&API{}).sidebarGit(context.Background(), root, "git/discard-file", req)
	if err != nil {
		return "", err
	}
	return token.(string), nil
}

func discardSelected(t *testing.T, root string, paths ...string) (string, error) {
	t.Helper()
	req := safetyRequest(t, root, Request{Paths: paths, Action: "preview"})
	hash, err := (&API{}).sidebarGit(context.Background(), root, "git/discard-selection", req)
	if err != nil {
		return "", err
	}
	req.Action, req.GitAction.Hash = "discard", hash.(string)
	token, err := (&API{}).sidebarGit(context.Background(), root, "git/discard-selection", req)
	if err != nil {
		return "", err
	}
	return token.(string), nil
}

func readText(t *testing.T, root, path string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, path))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestDiscardKeepsIgnoredFilesInTheWay(t *testing.T) {
	root := safetyRepo(t)
	write(t, root, ".gitignore", "*.env\n")
	write(t, root, "conf", "tracked\n")
	write(t, root, "dir/file", "tracked\n")
	run(t, root, "add", "-A")
	run(t, root, "commit", "-m", "Files")
	if err := os.Remove(filepath.Join(root, "conf")); err != nil {
		t.Fatal(err)
	}
	write(t, root, "conf/secret.env", "KEY\n")
	if _, err := discardFile(t, root, "conf"); err == nil || !strings.Contains(err.Error(), "in the way") {
		t.Fatal(err)
	}
	if _, err := Discard(root, "working", "conf", nil, func() string {
		d, err := ReadDiff(Query{Repo: root, Mode: "working", Path: "conf"})
		if err != nil {
			t.Fatal(err)
		}
		return d.Hash
	}()); err == nil || !strings.Contains(err.Error(), "in the way") {
		t.Fatal(err)
	}
	if got := readText(t, root, "conf/secret.env"); got != "KEY\n" {
		t.Fatal(got)
	}
	if err := os.RemoveAll(filepath.Join(root, "dir")); err != nil {
		t.Fatal(err)
	}
	write(t, root, "dir", "replacement\n")
	if err := checkRestoreObstacles(root, []string{"dir/file"}); err == nil {
		t.Fatal("A file replacing the parent directory was not detected")
	}
	if refs := run(t, root, "for-each-ref", "refs/soviff/discard"); refs != "" {
		t.Fatal(refs)
	}
}

func TestDiscardRestoresFileOverEmptyDirectory(t *testing.T) {
	root := safetyRepo(t)
	if err := os.Remove(filepath.Join(root, "hello.go")); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "hello.go", "empty"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := checkRestoreObstacles(root, []string{"hello.go"}); err != nil {
		t.Fatal(err)
	}
}

func TestDiscardIntentToAddRemovesFileAndUndoRestoresIt(t *testing.T) {
	for name, discard := range map[string]func(*testing.T, string) (string, error){
		"file": func(t *testing.T, root string) (string, error) { return discardFile(t, root, "new.txt") },
		"selection": func(t *testing.T, root string) (string, error) {
			return discardSelected(t, root, "new.txt", "hello.go")
		},
	} {
		t.Run(name, func(t *testing.T) {
			root := safetyRepo(t)
			write(t, root, "new.txt", "important\n")
			write(t, root, "hello.go", "changed\n")
			run(t, root, "add", "-N", "new.txt")
			token, err := discard(t, root)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(filepath.Join(root, "new.txt")); !os.IsNotExist(err) {
				t.Fatal("The new file was not removed", err)
			}
			if entries := run(t, root, "ls-files", "--", "new.txt"); entries != "" {
				t.Fatal(entries)
			}
			if err := UndoDiscard(root, token); err != nil {
				t.Fatal(err)
			}
			if got := readText(t, root, "new.txt"); got != "important\n" {
				t.Fatal(got)
			}
			if got := readText(t, root, "hello.go"); got != "changed\n" {
				t.Fatal(got)
			}
		})
	}
}

func TestDiscardIntentToAddRenameRestoresOriginal(t *testing.T) {
	root := safetyRepo(t)
	original := readText(t, root, "hello.go")
	if err := os.Rename(filepath.Join(root, "hello.go"), filepath.Join(root, "moved.go")); err != nil {
		t.Fatal(err)
	}
	run(t, root, "add", "-N", "moved.go")
	token, err := discardFile(t, root, "moved.go")
	if err != nil {
		t.Fatal(err)
	}
	if status := run(t, root, "status", "--porcelain"); status != "" || readText(t, root, "hello.go") != original {
		t.Fatal(status)
	}
	if err := UndoDiscard(root, token); err != nil {
		t.Fatal(err)
	}
	if got := readText(t, root, "moved.go"); got != original {
		t.Fatal(got)
	}
}

func TestStageAllSkipsNestedWorktrees(t *testing.T) {
	root := safetyRepo(t)
	outer := filepath.Join(t.TempDir(), "outer")
	run(t, root, "worktree", "add", "-b", "outer", outer)
	outer = resolveRealPath(outer)
	for i, checkout := range []string{root, outer} {
		nested := ".trees/agent [1]"
		run(t, checkout, "worktree", "add", "-b", []string{"one", "two"}[i], nested)
		write(t, checkout, "new.txt", "new\n")
		files, err := Status(Query{Repo: checkout, Mode: "unstaged"})
		if err != nil || len(files.Files) != 1 || files.Files[0].Path != "new.txt" {
			t.Fatal(files.Files, err)
		}
		if _, err := (&API{}).sidebarGit(context.Background(), checkout, "git/stage-all", safetyRequest(t, checkout, Request{})); err != nil {
			t.Fatal(err)
		}
		if staged := run(t, checkout, "diff", "--cached", "--name-only"); staged != "new.txt" {
			t.Fatal(staged)
		}
	}
	write(t, root, ".gitignore", ".trees/\n")
	if _, err := (&API{}).sidebarGit(context.Background(), root, "git/stage-all", safetyRequest(t, root, Request{})); err != nil {
		t.Fatal(err)
	}
}

func TestRemovingMissingWorktreeKeepsOthers(t *testing.T) {
	root := safetyRepo(t)
	base := resolveRealPath(t.TempDir())
	gone, unplugged := filepath.Join(base, "gone"), filepath.Join(base, "unplugged")
	run(t, root, "worktree", "add", "-b", "gone", gone)
	run(t, root, "worktree", "add", "-b", "unplugged", unplugged)
	if err := os.RemoveAll(gone); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(unplugged, unplugged+"-away"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := workspaces.RemoveTree(context.Background(), model.Project{Path: root}, model.Workspace{Kind: "worktree", Path: gone}, false, gitWithContext); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Rename(unplugged+"-away", unplugged); err != nil {
		t.Fatal(err)
	}
	run(t, unplugged, "status", "--short")
	list := strings.Split(run(t, root, "worktree", "list", "--porcelain"), "\n")
	if slices.Contains(list, "worktree "+filepath.ToSlash(gone)) || !slices.Contains(list, "worktree "+filepath.ToSlash(unplugged)) {
		t.Fatal(list)
	}
}

func TestInterruptedCheckoutReleasesIndexLock(t *testing.T) {
	root := safetyRepo(t)
	run(t, root, "switch", "-c", "slow")
	write(t, root, ".gitattributes", "*.bin filter=slow\n")
	write(t, root, "z.bin", "data\n")
	run(t, root, "add", "-A")
	run(t, root, "commit", "-m", "Slow")
	run(t, root, "switch", "main")
	started := filepath.Join(t.TempDir(), "started")
	run(t, root, "config", "filter.slow.smudge", "touch '"+filepath.ToSlash(started)+"'; sleep 20; cat")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := make(chan error, 1)
	go func() {
		_, err := gitWithContext(ctx, time.Minute, root, "switch", "slow")
		result <- err
	}()
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if _, err := os.Stat(started); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("The checkout filter did not start")
		}
	}
	if _, err := os.Stat(filepath.Join(root, ".git", "index.lock")); err != nil {
		t.Fatal(err)
	}
	cancel()
	if err := <-result; err == nil {
		t.Fatal("The checkout was not interrupted")
	}
	if _, err := os.Stat(filepath.Join(root, ".git", "index.lock")); !os.IsNotExist(err) {
		t.Fatal("The index lock remained", err)
	}
	run(t, root, "add", "-A")
}

func TestSyncKeepsLocalMergeCommits(t *testing.T) {
	for _, merged := range []bool{true, false} {
		for _, conflict := range []bool{false, true} {
			t.Run(map[bool]string{true: "merge", false: "linear"}[merged]+map[bool]string{true: " conflict", false: ""}[conflict], func(t *testing.T) {
				root := safetyRepo(t)
				bare := filepath.Join(t.TempDir(), "origin.git")
				run(t, root, "init", "--bare", "-b", "main", bare)
				run(t, root, "remote", "add", "origin", bare)
				run(t, root, "push", "-u", "origin", "main")
				run(t, root, "config", "pull.ff", "only")
				other := filepath.Join(t.TempDir(), "other")
				run(t, root, "clone", bare, other)
				run(t, other, "config", "user.name", "Other")
				run(t, other, "config", "user.email", "other@example.invalid")
				write(t, other, "remote.txt", "remote\n")
				run(t, other, "add", "-A")
				run(t, other, "commit", "-m", "Remote")
				run(t, other, "push")
				run(t, root, "switch", "-c", "feature")
				write(t, root, map[bool]string{true: "remote.txt", false: "feature.txt"}[conflict], "feature\n")
				run(t, root, "add", "-A")
				run(t, root, "commit", "-m", "Feature")
				feature := run(t, root, "rev-parse", "HEAD")
				run(t, root, "switch", "main")
				mode := "--ff-only"
				if merged {
					mode = "--no-ff"
				}
				run(t, root, "merge", mode, "feature")
				local := run(t, root, "rev-parse", "HEAD")
				before := run(t, bare, "rev-parse", "main")
				req := safetyRequest(t, root, Request{})
				req.Remote, req.Destination, req.ExpectedRemoteURLs = "origin", "main", []string{bare}
				_, err := (&API{}).sidebarGit(context.Background(), root, "git/sync", req)
				if conflict {
					want := map[bool]string{true: "merge", false: "rebase"}[merged]
					operation, opErr := operationName(root)
					if errorCode(err) != "git_conflict" || opErr != nil || operation != want {
						t.Fatal(err, operation, opErr)
					}
					if run(t, bare, "rev-parse", "main") != before {
						t.Fatal("A conflicted sync was pushed")
					}
					return
				}
				if err != nil {
					t.Fatal(err)
				}
				if run(t, root, "rev-parse", "HEAD") != run(t, bare, "rev-parse", "main") {
					t.Fatal("The synchronized branch was not pushed")
				}
				readText(t, root, "remote.txt")
				readText(t, root, "feature.txt")
				if merged {
					run(t, bare, "merge-base", "--is-ancestor", local, "main")
					run(t, bare, "merge-base", "--is-ancestor", feature, "main")
				} else if merges := run(t, root, "rev-list", "--merges", "HEAD"); merges != "" {
					t.Fatal("A linear sync created a merge", merges)
				}
			})
		}
	}
}

func operationAction(t *testing.T, root, action, op string) error {
	t.Helper()
	req := safetyRequest(t, root, Request{Action: op})
	_, err := (&API{}).sidebarGit(context.Background(), root, "git/operation/"+action, req)
	return err
}

func expectOperation(t *testing.T, root, want string) {
	t.Helper()
	got, err := operationName(root)
	if err != nil || got != want {
		t.Fatalf("operation = %q, %v; want %q", got, err, want)
	}
}

func pausedPicks(t *testing.T) string {
	t.Helper()
	root := safetyRepo(t)
	run(t, root, "switch", "-c", "picks")
	for _, text := range []string{"first", "second"} {
		path := map[string]string{"first": "hello.go", "second": "second.txt"}[text]
		write(t, root, path, text+"\n")
		run(t, root, "add", "-A")
		run(t, root, "commit", "-m", text)
	}
	run(t, root, "switch", "main")
	write(t, root, "hello.go", "main\n")
	run(t, root, "commit", "-am", "Main")
	if _, err := git(root, "cherry-pick", "picks~1", "picks"); err == nil {
		t.Fatal("Expected a conflict")
	}
	return root
}

func TestGitAmIsRecognizedAndCanBeStopped(t *testing.T) {
	for _, action := range []string{"abort", "skip"} {
		t.Run(action, func(t *testing.T) {
			root := safetyRepo(t)
			run(t, root, "switch", "-c", "patch")
			write(t, root, "hello.go", "patch\n")
			run(t, root, "commit", "-am", "Patch")
			patch := run(t, root, "format-patch", "-1", "-o", t.TempDir())
			run(t, root, "switch", "main")
			write(t, root, "hello.go", "main\n")
			run(t, root, "commit", "-am", "Main")
			head := run(t, root, "rev-parse", "HEAD")
			if _, err := git(root, "am", patch); err == nil {
				t.Fatal("Expected the patch to fail")
			}
			expectOperation(t, root, "am")
			write(t, root, "other.txt", "other\n")
			run(t, root, "add", "other.txt")
			version, err := readCheckout(root, true)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := commitStaged(context.Background(), root, version, GitAction{Message: "Wrong"}); err == nil || !strings.Contains(err.Error(), "git am") {
				t.Fatal(err)
			}
			run(t, root, "reset", "-q")
			if err := operationAction(t, root, action, "am"); err != nil {
				t.Fatal(err)
			}
			expectOperation(t, root, "")
			if run(t, root, "rev-parse", "HEAD") != head {
				t.Fatal("HEAD moved")
			}
		})
	}
}

func TestEmptyCherryPickCanBeSkipped(t *testing.T) {
	root := pausedPicks(t)
	write(t, root, "hello.go", "main\n")
	run(t, root, "add", "hello.go")
	if err := operationAction(t, root, "continue", "cherry-pick"); err == nil {
		t.Fatal("An empty commit was created")
	}
	stale := safetyRequest(t, root, Request{Action: "cherry-pick"})
	old := "0000000000000000000000000000000000000000"
	stale.ExpectedHead = &old
	if _, err := (&API{}).sidebarGit(context.Background(), root, "git/operation/skip", stale); err == nil {
		t.Fatal("A stale skip was accepted")
	}
	expectOperation(t, root, "cherry-pick")
	if err := operationAction(t, root, "skip", "cherry-pick"); err != nil {
		t.Fatal(err)
	}
	expectOperation(t, root, "")
	if readText(t, root, "second.txt") != "second\n" || readText(t, root, "hello.go") != "main\n" {
		t.Fatal("The remaining commit was not applied")
	}
}

func TestCherryPickSeriesRemainsVisibleAfterCommit(t *testing.T) {
	root := pausedPicks(t)
	write(t, root, "hello.go", "merged\n")
	run(t, root, "add", "hello.go")
	run(t, root, "commit", "-m", "Resolved")
	expectOperation(t, root, "cherry-pick")
	if err := operationAction(t, root, "skip", "cherry-pick"); err == nil || !strings.Contains(err.Error(), "already done") {
		t.Fatal(err)
	}
	if err := operationAction(t, root, "continue", "cherry-pick"); err != nil {
		t.Fatal(err)
	}
	expectOperation(t, root, "")
	if readText(t, root, "second.txt") != "second\n" {
		t.Fatal("The remaining commit was not applied")
	}
}

func TestContinueDoesNotDropUnappliedCherryPick(t *testing.T) {
	root := pausedPicks(t)
	run(t, root, "reset", "--hard")
	expectOperation(t, root, "cherry-pick")
	if err := operationAction(t, root, "continue", "cherry-pick"); err == nil || !strings.Contains(err.Error(), "not applied") {
		t.Fatal(err)
	}
	if err := operationAction(t, root, "abort", "cherry-pick"); err != nil {
		t.Fatal(err)
	}
	expectOperation(t, root, "")
}

func TestRevertSeriesAndRebaseCanBeSkipped(t *testing.T) {
	root := safetyRepo(t)
	for _, text := range []string{"one", "two", "three"} {
		write(t, root, "hello.go", text+"\n")
		run(t, root, "commit", "-am", text)
	}
	if _, err := git(root, "revert", "--no-edit", "HEAD~1", "HEAD~2"); err == nil {
		t.Fatal("Expected a conflict")
	}
	expectOperation(t, root, "revert")
	if err := operationAction(t, root, "skip", "revert"); err != nil && errorCode(err) != "git_conflict" {
		t.Fatal(err)
	}
	expectOperation(t, root, "revert")
	if err := operationAction(t, root, "abort", "revert"); err != nil {
		t.Fatal(err)
	}
	run(t, root, "switch", "-c", "topic", "HEAD~1")
	write(t, root, "hello.go", "topic\n")
	run(t, root, "commit", "-am", "Topic")
	if _, err := git(root, "rebase", "main"); err == nil {
		t.Fatal("Expected a conflict")
	}
	expectOperation(t, root, "rebase")
	if err := operationAction(t, root, "skip", "rebase"); err != nil {
		t.Fatal(err)
	}
	expectOperation(t, root, "")
	if run(t, root, "rev-parse", "topic") != run(t, root, "rev-parse", "main") {
		t.Fatal("The skipped commit remained")
	}
}

func conflictedRepo(t *testing.T) string {
	t.Helper()
	root := safetyRepo(t)
	write(t, root, "other.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n16\n17\n18\n19\n20\n")
	write(t, root, "gone.txt", "base\n")
	run(t, root, "add", "-A")
	run(t, root, "commit", "-m", "Base")
	run(t, root, "switch", "-c", "topic")
	write(t, root, "hello.go", "topic\n")
	write(t, root, "gone.txt", "topic\n")
	run(t, root, "commit", "-am", "Topic")
	run(t, root, "switch", "main")
	write(t, root, "hello.go", "main\n")
	run(t, root, "rm", "gone.txt")
	run(t, root, "commit", "-am", "Main")
	if _, err := git(root, "merge", "topic"); err == nil {
		t.Fatal("Expected a conflict")
	}
	return root
}

func TestDiscardUnrelatedFilesDuringConflict(t *testing.T) {
	original := "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n16\n17\n18\n19\n20\n"
	edited := strings.Replace(strings.Replace(original, "1\n2\n", "first\n2\n", 1), "20\n", "last\n", 1)
	for name, test := range map[string]struct {
		after   string
		discard func(*testing.T, string) (string, error)
	}{
		"file": {original, func(t *testing.T, root string) (string, error) { return discardFile(t, root, "other.txt") }},
		"selection": {original, func(t *testing.T, root string) (string, error) {
			return discardSelected(t, root, "other.txt", "new.txt", "intended.txt")
		}},
		"hunk": {strings.Replace(edited, "first\n", "1\n", 1), func(t *testing.T, root string) (string, error) {
			diff, err := ReadDiff(Query{Repo: root, Mode: "unstaged", Path: "other.txt"})
			if err != nil {
				t.Fatal(err)
			}
			first := 0
			return Discard(root, "unstaged", "other.txt", &first, diff.Hash)
		}},
	} {
		for _, resolved := range []bool{false, true} {
			t.Run(name+map[bool]string{true: " undo after resolving", false: ""}[resolved], func(t *testing.T) {
				root := conflictedRepo(t)
				write(t, root, "other.txt", edited)
				write(t, root, "new.txt", "new\n")
				write(t, root, "intended.txt", "intended\n")
				run(t, root, "add", "-N", "intended.txt")
				unmerged, marked, kept := run(t, root, "ls-files", "--unmerged"), readText(t, root, "hello.go"), readText(t, root, "gone.txt")
				token, err := test.discard(t, root)
				if err != nil {
					t.Fatal(err)
				}
				if got := readText(t, root, "other.txt"); got != test.after {
					t.Fatal(got)
				}
				if _, err := os.Stat(filepath.Join(root, "new.txt")); os.IsNotExist(err) != (name == "selection") {
					t.Fatal(err)
				}
				if resolved {
					write(t, root, "hello.go", "resolved\n")
					run(t, root, "add", "hello.go", "gone.txt")
				}
				if err := UndoDiscard(root, token); err != nil {
					t.Fatal(err)
				}
				for path, want := range map[string]string{"other.txt": edited, "new.txt": "new\n", "intended.txt": "intended\n"} {
					if got := readText(t, root, path); got != want {
						t.Fatal(path, got)
					}
				}
				if resolved {
					if readText(t, root, "hello.go") != "resolved\n" || run(t, root, "ls-files", "--unmerged") != "" {
						t.Fatal("Undo changed the conflict resolution")
					}
				} else if run(t, root, "ls-files", "--unmerged") != unmerged || readText(t, root, "hello.go") != marked || readText(t, root, "gone.txt") != kept {
					t.Fatal("Discard changed the conflicted files")
				}
				expectOperation(t, root, "merge")
			})
		}
	}
}

func TestDiscardRefusesConflictedFile(t *testing.T) {
	root := conflictedRepo(t)
	before, unmerged := readText(t, root, "hello.go"), run(t, root, "ls-files", "--unmerged")
	called := false
	_, err := undoableDiscard(root, []string{"hello.go"}, func() error { called = true; return nil })
	if err == nil || !strings.Contains(err.Error(), "Resolve the conflict in hello.go") || called {
		t.Fatal(err, called)
	}
	if readText(t, root, "hello.go") != before || run(t, root, "ls-files", "--unmerged") != unmerged {
		t.Fatal("The conflicted file changed")
	}
}

func TestForcePushIsOfferedOnlyForOwnRewrites(t *testing.T) {
	commit := func(t *testing.T, root, path, message string, args ...string) {
		write(t, root, path, message+"\n")
		run(t, root, "add", "-A")
		run(t, root, append([]string{"commit", "-m", message}, args...)...)
	}
	foreign := func(t *testing.T, bare string) {
		other := filepath.Join(t.TempDir(), "other")
		run(t, filepath.Dir(bare), "clone", bare, other)
		run(t, other, "config", "user.name", "Other")
		run(t, other, "config", "user.email", "other@example.invalid")
		commit(t, other, "foreign.txt", "foreign")
		run(t, other, "push")
	}
	for name, test := range map[string]struct {
		rewrite func(*testing.T, string, string)
		allowed bool
	}{
		"two amends": {func(t *testing.T, root, bare string) {
			commit(t, root, "a.txt", "amend 1", "--amend")
			commit(t, root, "a.txt", "amend 2", "--amend")
		}, true},
		"amend and commit": {func(t *testing.T, root, bare string) {
			commit(t, root, "a.txt", "amend", "--amend")
			commit(t, root, "b.txt", "next")
		}, true},
		"squash": {func(t *testing.T, root, bare string) {
			run(t, root, "reset", "--soft", "HEAD~2")
			run(t, root, "commit", "-m", "squash")
		}, true},
		"amend after sync": {func(t *testing.T, root, bare string) {
			foreign(t, bare)
			commit(t, root, "b.txt", "local")
			run(t, root, "pull", "--rebase")
			run(t, root, "reset", "--soft", "HEAD~3")
			run(t, root, "commit", "-m", "squash")
		}, true},
		"foreign commits": {func(t *testing.T, root, bare string) {
			foreign(t, bare)
			commit(t, root, "a.txt", "amend", "--amend")
			run(t, root, "fetch")
		}, false},
		"foreign commits without rewrite": {func(t *testing.T, root, bare string) {
			foreign(t, bare)
			commit(t, root, "b.txt", "local")
			run(t, root, "fetch")
		}, false},
		"no branch history": {func(t *testing.T, root, bare string) {
			commit(t, root, "a.txt", "amend", "--amend")
			run(t, root, "reflog", "expire", "--expire=now", "refs/heads/main")
		}, false},
	} {
		t.Run(name, func(t *testing.T) {
			root := safetyRepo(t)
			bare := filepath.Join(t.TempDir(), "origin.git")
			run(t, root, "init", "--bare", "-b", "main", bare)
			run(t, root, "remote", "add", "origin", bare)
			commit(t, root, "first.txt", "first")
			commit(t, root, "a.txt", "second")
			run(t, root, "push", "-u", "origin", "main")
			test.rewrite(t, root, bare)
			before := run(t, bare, "rev-parse", "main")
			state, err := gitPublishState(root)
			if err != nil || state.Ahead == nil || *state.Ahead == 0 || *state.Behind == 0 {
				t.Fatal(state.Ahead, state.Behind, err)
			}
			want := ""
			if test.allowed {
				want = before
			}
			if state.RewriteLease != want {
				t.Fatalf("lease = %q, want %q", state.RewriteLease, want)
			}
			req := safetyRequest(t, root, Request{})
			req.Remote, req.Destination, req.ExpectedRemoteURLs = "origin", "main", []string{bare}
			req.GitAction.Hash = before
			_, err = (&API{}).sidebarGit(context.Background(), root, "git/force-with-lease", req)
			after := run(t, bare, "rev-parse", "main")
			if test.allowed && (err != nil || after != run(t, root, "rev-parse", "HEAD")) || !test.allowed && (err == nil || after != before) {
				t.Fatal(err, after)
			}
		})
	}
}

func TestForcePushRejectsUnseenRemoteCommit(t *testing.T) {
	root := safetyRepo(t)
	bare := filepath.Join(t.TempDir(), "origin.git")
	run(t, root, "init", "--bare", "-b", "main", bare)
	run(t, root, "remote", "add", "origin", bare)
	run(t, root, "push", "-u", "origin", "main")
	run(t, root, "commit", "--amend", "-m", "Amended")
	lease := rewrittenUpstream(root)
	other := filepath.Join(t.TempDir(), "other")
	run(t, root, "clone", bare, other)
	run(t, other, "-c", "user.name=Other", "-c", "user.email=other@example.invalid", "commit", "--allow-empty", "-m", "Foreign")
	run(t, other, "push")
	remote := run(t, bare, "rev-parse", "main")
	req := safetyRequest(t, root, Request{})
	req.Remote, req.Destination, req.ExpectedRemoteURLs = "origin", "main", []string{bare}
	req.GitAction.Hash = lease
	if _, err := (&API{}).sidebarGit(context.Background(), root, "git/force-with-lease", req); lease == "" || errorCode(err) != "git_push_rejected" {
		t.Fatal(lease, err)
	}
	if run(t, bare, "rev-parse", "main") != remote {
		t.Fatal("A foreign commit was overwritten")
	}
}
